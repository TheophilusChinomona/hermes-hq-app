package com.hqbot.android.livetiles

import com.hqbot.android.HqApi
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

/** Preserve the exact wire identity. Do not substitute the foreground Bot or chat. */
internal data class LiveTilePin(
    val accountId: String,
    val profile: String,
    val sessionId: String,
    val pinId: String,
    val path: String,
    val pinnedAt: Double,
    val version: Int = 0
) {
    val html get() = path.endsWith(".html", true) || path.endsWith(".htm", true)

    internal fun valid(): Boolean =
        accountId.isNotBlank() && pinId.isNotBlank() && pinId.length <= 8192 &&
            profile != "all" && profile.matches(Regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}")) &&
            pinnedAt.isFinite() && pinnedAt >= 0 && version in 0 until VERSION_LIMIT &&
            (sessionId.isEmpty() || sessionId.isNotBlank() && sessionId.length <= 512 &&
                sessionId !in listOf(".", "..", "draft-new") && '/' !in sessionId && '\\' !in sessionId &&
                !unsafeText.containsMatchIn(sessionId) && !sensitive(sessionId)) &&
            (liveData.matches(path) || (html || path.endsWith(".tile.json", true)) && safeTilePath(path))

    // A wire id can contain the path. Don't put it in logs or Compose diagnostics.
    override fun toString() = "LiveTilePin"
}

/**
 * Only create Approved for the current, locally approved *file* pin on this gateway.
 * A message, even one with the same file name, is always Attachment. For a hidden
 * preview, a stale reading, editing or an unavailable owner use Unavailable.
 */
internal sealed interface LiveTileAccess {
    data object Attachment : LiveTileAccess
    data object Unavailable : LiveTileAccess
    data class Approved(
        val pin: LiveTilePin,
        val title: String,
        val gatewayName: String,
        val readOnly: Boolean,
        val botBusy: Boolean = false
    ) : LiveTileAccess
}

internal const val PAGE_LIMIT = 2 * 1024 * 1024
internal const val INDEX_LIMIT = 256 * 1024
internal const val VERSION_LIMIT = 100_000_000
internal const val PIN_KEY = "hermes-hq-sync.pins"
internal const val STALE = "This tile or its history changed. Refresh and review it again."
internal const val OWNER_CHANGED = "Reopen this tile from its original gateway and Bot."
internal const val INVALID = "HQ couldn’t verify these version files. Check the source and refresh versions."
internal const val READ_ONLY = "This gateway is read-only."
internal const val BUSY = "Finish the current action first."
internal const val UNCERTAIN = "The gateway may have saved part of this change. Refresh versions and check the tile before making another change."

internal class TileProblem(val words: String) : IllegalStateException(words)
internal fun verify(condition: Boolean, message: String = INVALID) {
    if (!condition) throw TileProblem(message)
}

internal fun Exception.tileMessage(): String {
    if (this is TimeoutCancellationException) return "The gateway took too long to respond. Refresh and try again."
    if (this is CancellationException) throw this
    return (this as? TileProblem)?.words ?: "HQ couldn’t verify the tile. Check the connection and refresh."
}

private val liveData = Regex("""(?i)hq-live://(?:usage|jobs)/[a-f0-9-]{36}\.tile\.json""")
internal val unsafeText = Regex("""[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]""")
private val privateComponent = Regex(
    """(?i)(?:\.git|\.ssh|\.gnupg|\.aws|\.kube|\.docker|\.netrc|\.npmrc|\.env(?:\..*)?|id_(?:rsa|ed25519|ecdsa|dsa)|credentials(?:\.json)?|secrets|keys|.*\.versions)"""
)
private val privateContent = Regex(
    """(?i)(?:-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:bearer|basic)\s+[-\w./+=~]+|\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}|\beyJ[\w-]{3,}\.[\w-]+\.[\w-]+|(?:api[_ -]?key|token|secret|password|passcode|pwd|verification code|one[- ]time code|otp|pin)["']?\s*(?:is\s+|[:=]\s*)\S|https?://[^/\s:@]+:[^/\s]*@)"""
)

internal fun sensitive(value: String) = privateContent.containsMatchIn(value)
internal fun displayWords(value: String, limit: Int = 120, fallback: String = "Tile"): String {
    if (sensitive(value)) return fallback
    val clean = unsafeText.replace(value, " ").trim()
    return clean.take(limit).dropLastWhile { it.isHighSurrogate() }.ifEmpty { fallback }
}

private val drive = Regex("""^[a-zA-Z]:[/\\]""")
private val encodedByte = Regex("%[0-9a-fA-F]{2}")
private val deviceName = Regex("""(?i)(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?""")

/** No URI conversion, relative path, traversal, UNC, device alias or nested version store. */
internal fun safeTilePath(value: String): Boolean {
    if (value.length !in 1..4096 || unsafeText.containsMatchIn(value) || sensitive(value) ||
        encodedByte.containsMatchIn(value) || value.startsWith("//")) return false
    val windows = drive.containsMatchIn(value)
    if ('\\' in value && (!windows || '/' in value)) return false
    val tail = when {
        windows -> value.drop(3).replace('\\', '/')
        value.startsWith("~/") -> value.drop(2)
        value.startsWith('/') -> value.drop(1)
        else -> return false
    }
    val names = tail.split('/')
    return names.all { name ->
        name.isNotBlank() && name == name.trim() && !name.endsWith('.') && ':' !in name &&
            name.none { it in "?#*\"<>|" } && !privateComponent.matches(name) &&
            (!windows || !deviceName.matches(name))
    } && names.last().substringBeforeLast('.').isNotBlank()
}

internal fun ByteArray.completeText(limit: Int): String {
    verify(size in 1 until limit)
    val text = try {
        Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(this)).toString()
    } catch (_: java.nio.charset.CharacterCodingException) {
        throw TileProblem(INVALID)
    }
    verify(text.isNotBlank() && '\u0000' !in text)
    return text
}

internal fun digest(value: String): String {
    val bytes = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
    val alphabet = "0123456789abcdef"
    return buildString(64) {
        for (byte in bytes) {
            val number = byte.toInt() and 255
            append(alphabet[number shr 4])
            append(alphabet[number and 15])
        }
    }
}

internal fun JSONObject.intField(key: String): Int {
    val n = opt(key) as? Number ?: throw TileProblem(INVALID)
    return n.toInt().also { verify(it.toDouble() == n.toDouble() && it >= 0) }
}

internal fun JSONObject.checked(): JSONObject {
    verify((isNull("error") || opt("error") == false || opt("error") == "") &&
        (!has("ok") || opt("ok") == true) && (!has("success") || opt("success") == true))
    return this
}

private fun JSONObject.readOnly(): Boolean =
    listOf("read_only", "readOnly").any { has(it) && opt(it) != false } ||
        has("can_write") && opt("can_write") != true

/** Revalidate the pin on the shared board without ever changing its metadata. */
internal fun verifyPin(response: JSONObject, pin: LiveTilePin): Boolean {
    val profiles = response.checked().optJSONArray("profiles") ?: throw TileProblem(OWNER_CHANGED)
    val rows = List(profiles.length()) { profiles.optJSONObject(it) ?: throw TileProblem(OWNER_CHANGED) }
    val defaults = rows.filter { it.opt("name") == "default" }
    val board = (if (defaults.isEmpty()) rows.filter { it.opt("is_default") == true } else defaults)
        .singleOrNull() ?: throw TileProblem(OWNER_CHANGED)
    val bot = rows.singleOrNull { it.opt("name") == pin.profile } ?: throw TileProblem(OWNER_CHANGED)
    val hidden = bot.optJSONObject("ui_meta")?.optJSONObject("hermes-bots")?.opt("hidden")
    verify(hidden == null || hidden == false, OWNER_CHANGED)
    val envelope = board.optJSONObject("ui_meta")?.optJSONObject(PIN_KEY) ?: throw TileProblem(STALE)
    verify(envelope.intField("v") == 1 && (envelope.opt("at") as? Number)?.toDouble()?.isFinite() == true, STALE)
    val pins = envelope.optJSONObject("data")?.optJSONArray("pins") ?: throw TileProblem(STALE)
    val row = (0 until pins.length()).map { pins.optJSONObject(it) ?: throw TileProblem(STALE) }
        .singleOrNull { it.opt("id") == pin.pinId } ?: throw TileProblem(STALE)
    verify(row.opt("kind") == "file" && row.opt("profile") == pin.profile && row.opt("sessionId") == pin.sessionId &&
        row.opt("value") == pin.path && (row.opt("pinnedAt") as? Number)?.toDouble() == pin.pinnedAt &&
        (if (row.isNull("version")) 0 else row.intField("version")) == pin.version, STALE)
    return !response.readOnly() && !board.readOnly() && !bot.readOnly()
}

/**
 * Keep one session in the owning surface. current() must read the live approval and
 * pin, not capture the original boolean. Close it when the surface goes away.
 */
internal class LiveTileSession private constructor(
    private val api: HqApi,
    val pin: LiveTilePin,
    private val current: () -> LiveTileAccess
) {
    private val foregroundProfile = api.profile
    val demo = api.demo
    private val closed = AtomicBoolean()
    private val generation = AtomicLong()
    @Volatile private var visible = true
    @Volatile private var workingGeneration: Long? = null
    val versions = TileVersions(this)

    fun close() {
        closed.set(true)
        versions.discard()
    }
    internal val visibility get() = generation.get()
    internal fun foreground(resumed: Boolean) {
        visible = resumed
        if (!resumed) {
            generation.incrementAndGet()
            versions.dismissReview()
        }
    }

    fun access(): LiveTileAccess.Approved {
        val approved = current() as? LiveTileAccess.Approved ?: throw TileProblem(OWNER_CHANGED)
        verify(!closed.get() && approved.pin == pin && api.accountId == pin.accountId &&
            api.profile == foregroundProfile && api.demo == demo &&
            (pin.profile == foregroundProfile || pin.profile in api.profiles), OWNER_CHANGED)
        return approved
    }

    suspend fun checkActive(write: Boolean = false) {
        currentCoroutineContext().ensureActive()
        verify(visible && workingGeneration?.let { it == visibility } != false, STALE)
        val access = access()
        if (write) verify(!access.readOnly, READ_ONLY)
    }

    suspend fun checkBoard(write: Boolean = false): Boolean {
        checkActive(write)
        val response = api.rpc("profiles.list", JSONObject().put("include_sessions", false))
        checkActive(write)
        val writable = verifyPin(response, pin) && !access().readOnly
        if (write) verify(writable, READ_ONLY)
        return writable
    }

    // Only the confined file store can construct a route. The UI receives no raw transport.
    internal fun owns(connection: HqApi) = api === connection
    internal fun files() = VersionFiles(this, api)

    /** A second window cannot queue a mutation or handoff behind an old confirmation. */
    suspend fun <T> exclusive(action: suspend () -> T): T {
        checkActive()
        val key = Triple(pin.accountId, pin.profile, pin.path)
        verify(active.add(key), BUSY)
        workingGeneration = visibility
        try {
            checkActive()
            return action()
        } finally {
            workingGeneration = null
            active.remove(key)
        }
    }

    companion object {
        private val active = ConcurrentHashMap.newKeySet<Triple<String, String, String>>()

        fun open(api: HqApi, binding: LiveTileAccess, current: () -> LiveTileAccess): LiveTileSession? {
            val pin = (binding as? LiveTileAccess.Approved)?.pin ?: return null
            if (!pin.valid() || api.demo && api !is DemoTileGateway &&
                api !is com.hqbot.android.library.LibraryDemo &&
                api !is com.hqbot.android.tileschedule.TileScheduleDemo) return null
            val session = LiveTileSession(api, pin, current)
            return try { session.access(); session } catch (_: TileProblem) { null }
        }
    }
}
