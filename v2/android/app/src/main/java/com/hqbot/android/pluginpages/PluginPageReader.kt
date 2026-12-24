package com.hqbot.android.pluginpages

import com.hqbot.android.HqApi
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/**
 * The host calls this for More, search and pin restoration. Pass available=false for OpenClaw
 * or a disabled feature, and expose the composable only on supported Hermes connections.
 * The supplied profiles must be the account's visible roster. No directory is kept globally.
 */
suspend fun discoverPluginPages(api: HqApi, available: Boolean = true): PluginPageDirectory {
    val source = api.pageReader()
    return source.discover(source.current(), available = available)
}

internal fun HqApi.pageReader() = PluginPageReader(
    current = { pageScope() },
    bytes = { path, bot -> download(path, profile = bot) },
    json = { path, bot -> request(path, method = "GET", profile = bot) },
)

internal const val DIRECTORY_PATH = "/api/dashboard/plugins"

internal sealed interface PageRead {
    data class Records(val rows: List<PageRecord>) : PageRead
    data class Document(val blocks: List<DocumentBlock>) : PageRead
    data class Problem(val issue: PluginPageIssue) : PageRead
}

internal data class PageSnapshot(
    val directory: PluginPageDirectory,
    val destination: String,
    val content: PageRead? = null,
)

/** The caller owns the foreground lifetime. A new owner cancels the previous read, including retries. */
internal suspend fun PluginPageReader.observe(
    scope: PageScope,
    selection: StateFlow<String>,
    publish: (PageSnapshot) -> Unit,
) {
    val directory = discover(scope, selection.value)
    selection.collectLatest { destination ->
        val snapshot = PageSnapshot(directory, destination)
        publish(snapshot)
        if (directory.resolve(destination) != null) {
            val result = open(directory, destination)
            currentCoroutineContext().ensureActive()
            if (selection.value == destination) publish(snapshot.copy(content = result))
        }
    }
}

/** No caller-supplied URLs, verbs, queries or request bodies cross this boundary. */
internal class PluginPageReader(
    val current: () -> PageScope,
    private val bytes: suspend (path: String, profile: String) -> ByteArray,
    private val json: suspend (path: String, profile: String) -> JSONObject,
) {
    private suspend fun checkCurrent(scope: PageScope) {
        currentCoroutineContext().ensureActive()
        if (scope != current()) throw PageProblem(PluginPageIssue.CHANGED)
    }

    private suspend fun <T : Any> read(
        scope: PageScope,
        block: suspend () -> T,
    ): T {
        checkCurrent(scope)
        val value = try {
            withTimeoutOrNull(25_000) { block() } ?: throw PageProblem(PluginPageIssue.TIMEOUT)
        } catch (_: TimeoutCancellationException) {
            // A transport with its own shorter deadline can time out while this screen is still active.
            checkCurrent(scope)
            throw PageProblem(PluginPageIssue.TIMEOUT)
        } catch (e: CancellationException) {
            throw e
        } catch (e: PageProblem) {
            throw e
        } catch (_: Exception) {
            // Transport error bodies can contain private URLs. Never put them in the UI.
            checkCurrent(scope)
            throw PageProblem(PluginPageIssue.FAILED)
        }
        checkCurrent(scope)
        return value
    }

    private suspend fun list(scope: PageScope, profile: String): List<PageManifest> = read(scope) {
        if (profile !in scope.profiles) invalid()
        val reply = if (scope.demo) SamplePages.directory(profile) else bytes(DIRECTORY_PATH, profile)
        readManifest(reply, scope, profile)
    }

    private data class BotPages(
        val profile: String,
        val entries: List<PageManifest> = emptyList(),
        val error: PluginPageIssue? = null,
    )

    suspend fun discover(
        scope: PageScope,
        requested: String = "",
        available: Boolean = true,
    ): PluginPageDirectory = withContext(Dispatchers.IO) {
        fun failed(issue: PluginPageIssue) = PluginPageDirectory(scope, emptyList(), problem = issue)
        if (!available || (!scope.demo && scope.account.isBlank()) || scope.profiles.isEmpty()) {
            return@withContext failed(PluginPageIssue.UNAVAILABLE)
        }
        if (requested.isNotEmpty() && !scope.owns(requested)) {
            return@withContext failed(PluginPageIssue.CHANGED)
        }
        try {
            // Match PluginPagesMore's two-read ceiling and keep roster order on partial success.
            val results = scope.profiles.chunked(2).flatMap { pair ->
                checkCurrent(scope)
                pair.map { bot ->
                    async {
                        try {
                            BotPages(bot, list(scope, bot))
                        } catch (e: PageProblem) {
                            BotPages(bot, error = e.issue)
                        }
                    }
                }.awaitAll()
            }
            checkCurrent(scope)
            if (results.any { it.error == PluginPageIssue.CHANGED }) {
                return@withContext failed(PluginPageIssue.CHANGED)
            }
            val errors = results.mapNotNull { result -> result.error?.let { result.profile to it } }.toMap()
            PluginPageDirectory(scope, results.flatMap { it.entries }, errors)
        } catch (e: PageProblem) {
            failed(e.issue)
        }
    }

    suspend fun open(directory: PluginPageDirectory, destination: String): PageRead = withContext(Dispatchers.IO) {
        val scope = directory.scope
        val previous = directory.manifests.singleOrNull { it.link.destination == destination }
            ?: return@withContext PageRead.Problem(PluginPageIssue.CHANGED)
        val link = previous.link
        try {
            // Look up the exact install again before touching any plugin content. Never substitute a
            // different Bot, even if its label, tab path and bundle all match.
            val fresh = list(scope, link.profile).singleOrNull { it.link.destination == destination }
                ?: throw PageProblem(PluginPageIssue.CHANGED)
            if (fresh != previous) throw PageProblem(PluginPageIssue.CHANGED)
            read(scope) {
                when (link.preview) {
                    PluginPagePreview.DATA -> {
                        val route = dataPath(fresh) ?: throw PageProblem(PluginPageIssue.UNSUPPORTED)
                        val reply = if (scope.demo) SamplePages.records(route, link.profile) else json(route, link.profile)
                        readRecords(reply, scope, link)
                    }
                    PluginPagePreview.DOCUMENT -> {
                        val path = fresh.folder + fresh.entry
                        val file = if (scope.demo) SamplePages.document(path, link.profile) else bytes(path, link.profile)
                        readDocument(file, fresh.entry.substringAfterLast('.').lowercase(Locale.ROOT))
                    }
                    PluginPagePreview.UNSUPPORTED -> throw PageProblem(PluginPageIssue.UNSUPPORTED)
                }
            }
        } catch (e: PageProblem) {
            PageRead.Problem(e.issue)
        }
    }
}

/** The SDK has no universal page-data endpoint. Only request the reads defined by these plugins. */
internal fun dataPath(manifest: PageManifest): String? {
    if (!manifest.hasApi || manifest.link.preview != PluginPagePreview.DATA) return null
    return nativeEndpoint(manifest.link.plugin, manifest.link.pageKey)
}

internal fun nativeEndpoint(plugin: String, pageKey: String): String? =
    when (plugin to pageKey) {
        "field-notes" to "/field-notes" -> "/api/plugins/field-notes/notes"
        "notes" to "/notes" -> "/api/plugins/notes/items"
        "memory-wiki" to "/memory-wiki" -> "/api/plugins/memory-wiki/overview"
        "hermes-hq-proactive" to "/proactive" -> "/api/plugins/hermes-hq-proactive/overview"
        else -> null
    }
