package com.hqbot.android.quick

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import org.json.JSONObject

/** Optional, read-only summaries from the host. See [QuickFeed] for identity and target rules. */
val LocalQuickFeed = compositionLocalOf<QuickFeed?> { null }
internal val LocalCommandStars = compositionLocalOf<List<String>> { emptyList() }
internal val LocalQuickAction = compositionLocalOf<((QuickTile, Handoff) -> Boolean)?> { null }

internal sealed interface QuickScreen {
    data object Gallery : QuickScreen
    data object Layouts : QuickScreen
    data object Pages : QuickScreen
    data class PageForm(val before: FavoritePage?) : QuickScreen
    data class Setup(val initial: QuickTile, val existing: Boolean) : QuickScreen
    data class Review(
        val tile: QuickTile, val page: String, val template: String?, val question: String
    ) : QuickScreen
    data class Ask(val tile: QuickTile) : QuickScreen
    data object Library : QuickScreen
    data class PromptForm(
        val source: Prompt? = null, val initialText: String = "", val messageId: String? = null
    ) : QuickScreen
    data class Reuse(val prompt: Prompt?, val messageId: String?, val original: String) : QuickScreen
    data class SavedReplies(val tile: QuickTile) : QuickScreen
}

internal data class Confirmation(
    val title: String, val text: String, val action: String, val accept: () -> Unit
)

internal class QuickNavigation {
    private val stack = mutableStateListOf<QuickScreen>()
    val current get() = stack.lastOrNull()
    var editing by mutableStateOf(false)
    var searching by mutableStateOf(false)
    var query by mutableStateOf("")
    var galleryQuery by mutableStateOf("")
    var libraryQuery by mutableStateOf("")
    var bookmarks by mutableStateOf(false)
    var dirty by mutableStateOf(false)
    var confirm by mutableStateOf<Confirmation?>(null)
    var status by mutableStateOf("")
    var error by mutableStateOf("")
    var reveal by mutableStateOf<String?>(null)
    val canGoBack get() = current != null || editing || searching
    val positions = mutableMapOf<String, LazyListState>()
    val inputs = mutableStateMapOf<AskKey, String>()
    val replies = mutableStateMapOf<AskKey, QuickReply>()
    val dismissed = mutableStateMapOf<AskKey, QuickReply>()

    fun push(screen: QuickScreen) {
        if (current == screen) return
        reveal = null
        if (screen == QuickScreen.Gallery) galleryQuery = ""
        stack.add(screen)
        dirty = false
        error = ""
        status = ""
    }

    fun pop() {
        if (stack.isNotEmpty()) stack.removeAt(stack.lastIndex)
        dirty = false
        error = ""
    }

    fun closeSearch() {
        searching = false
        query = ""
    }

    fun home(showId: String? = null) {
        stack.clear()
        reveal = showId
        dirty = false
        error = ""
        closeSearch()
    }

    fun back() {
        when {
            confirm != null -> confirm = null
            dirty -> confirm = Confirmation("Discard changes?", "Your saved copy will stay as it is.", "Discard") { pop() }
            current != null -> pop()
            searching -> closeSearch()
            else -> editing = false
        }
    }

    fun removeTransient(id: String) {
        inputs.keys.filter { it.id == id }.forEach { inputs.remove(it) }
        replies.keys.filter { it.id == id }.forEach { replies.remove(it) }
        dismissed.keys.filter { it.id == id }.forEach { dismissed.remove(it) }
    }
}

internal class QuickSession(
    val board: QuickBoard,
    val scope: QuickScope,
    val feed: QuickFeed,
    val saved: Map<String, String>,
    val nav: QuickNavigation,
    val current: () -> Boolean,
    val currentCard: (QuickTile) -> Boolean,
    private val change: (JSONObject) -> Unit,
    private val save: (String, String?) -> Unit,
    private val draft: (String, String) -> Unit,
    private val route: (String) -> Unit,
    val action: ((QuickTile, Handoff) -> Boolean)? = null
) {
    fun commit(updated: QuickBoard, message: String = ""): Boolean {
        if (board.locked || !current()) {
            nav.error = "Favorites changed. Review the latest version."
            return false
        }
        change(updated.state())
        nav.error = ""
        nav.status = message
        return true
    }

    fun add(tile: QuickTile) = nav.push(QuickScreen.Setup(tile, existing = false))
    fun edit(tile: QuickTile) = nav.push(QuickScreen.Setup(tile, existing = true))
    fun review(tile: QuickTile, question: String = "") {
        nav.push(QuickScreen.Review(tile, board.selected, tile.template(board.prompts), question))
    }
    fun remove(tile: QuickTile) {
        val title = if (tile.belongsTo(scope)) tile.title else "this action"
        nav.confirm = Confirmation("Remove $title?", "Only the shortcut is removed from Favorites.", "Remove") {
            if (commit(board.remove(tile.id), "Removed from Favorites")) nav.removeTransient(tile.id)
        }
    }
    fun toggleSaved(id: String, value: String?) {
        if (id.isBlank() || !current()) return
        save(id, value)
    }

    // The only two handoffs. Both are called synchronously from a tap or key activation.
    fun open(destination: String) {
        if (!current() || destination !in scope.routes || destination !in quickRoutes) {
            nav.error = "That destination is no longer available."
            return
        }
        route(destination)
    }

    fun openDraft(bot: String, text: String) {
        if (!current() || (!scope.demo && scope.account.isBlank()) || !scope.knows(bot) || text.length > TEXT_LIMIT) {
            nav.error = "The Bot or draft changed. Review it again."
            return
        }
        draft(bot, text)
    }

    fun perform(tile: QuickTile, handoff: Handoff) {
        if (!current() || action?.invoke(tile, handoff) == true) return
        when (handoff) {
            is Handoff.Draft -> openDraft(handoff.profile, handoff.text)
            is Handoff.Destination -> open(handoff.id)
            is Handoff.Address -> Unit
        }
    }

    fun activate(tile: QuickTile) {
        if (!current() || board.find(tile.id)?.signature != tile.signature) return
        val reason = issue(tile, scope, board.prompts, feed)
        if (reason != null) {
            nav.error = reason
            return
        }
        when (tile.kind) {
            "section" -> commit(board.put(tile.change("collapsed" to true.takeUnless { tile.data.flag("collapsed") })))
            "page" -> open(tile["page"])
            "quick-ask", "inline-ask" -> nav.push(QuickScreen.Ask(tile))
            "open-chat", "bot-card" -> perform(tile, Handoff.Draft(tile.bot, ""))
            "new-chat" -> if (tile["message"].isBlank() && tile["project"].isBlank()) perform(tile, Handoff.Draft(tile.bot, "")) else review(tile)
            "memo", "talk", "run-job", "routine", "send", "prompt", "slash-command", "link",
            "files-folder", "dashboard-page", "dashboard-tile", "group-chat", "chat-session" -> review(tile)
            else -> tile.type?.route?.let { perform(tile, Handoff.Destination(it)) }
        }
    }
}

/**
 * Mount under the host's Favorites heading (mobile route "quick-actions", old alias "favorites").
 * The caller replaces the signed-in account's JSON on every change. Use withQuickFavorites for
 * already merged sync data and quickFavoritesDocument for outgoing data. Store the separate
 * "hq.prompts.library" array using the host's protected settings path. Start with JSONObject()
 * for a new account. An empty synced layout should come through withQuickFavorites to mark it
 * as intentionally empty. Keep both state and saved separate for each account and for demo.
 * For a user-initiated composer shortcut, call onChange(quickPersonalPage(api, state)) and
 * then navigate to "quick-actions". No conversation or current profile is changed here.
 *
 * onDraft(profile, "") means open that Bot’s composer without replacing a draft. For other text,
 * stage for review, preserving existing draft/attachments/quotes. Never interpret a slash command
 * here. onRoute receives one of quickRouteIds only. The host owns the actual destination and Back.
 * Keep the encrypted saved message store separate from the library. Pass fresh objects on changes.
 * onSave(id, null) removes a saved message. No answer text is written into the account JSON
 * unless the user explicitly makes a reusable prompt. Optional trusted summaries and replies
 * are supplied with CompositionLocalProvider(LocalQuickFeed provides feed) { QuickPage(...) }.
 * The transport methods on HqApi are never invoked. Native clients retain their own behavior
 * for synced actions. The explicit draft review policy here applies only to this Android UI.
 */
@Composable
fun QuickPage(
    api: HqApi,
    state: JSONObject,
    saved: Map<String, String>,
    onChange: (JSONObject) -> Unit,
    onSave: (String, String?) -> Unit,
    onDraft: (profile: String, text: String) -> Unit,
    onRoute: (String) -> Unit
) {
    val supplied = LocalQuickFeed.current?.takeIf { !api.demo && it.accountId == api.accountId }
    val scope = QuickScope.from(api, supplied?.routes)
    key(scope.account, scope.profile, scope.demo) {
        val nav = remember { QuickNavigation() }
        val board = remember(state, scope) { readBoard(state, scope) }
        val done = board.demoDone()
        val feed = remember(scope, supplied, done) {
            if (scope.demo) demoFeed(scope, done) else supplied.forScope(scope)
        }
        val latestBoard by rememberUpdatedState(board)
        val latestFeed by rememberUpdatedState(feed)
        val latestSaved by rememberUpdatedState(saved)
        val latestApi by rememberUpdatedState(api)
        val latestChange by rememberUpdatedState(onChange)
        val latestSave by rememberUpdatedState(onSave)
        val latestDraft by rememberUpdatedState(onDraft)
        val latestRoute by rememberUpdatedState(onRoute)
        val session = QuickSession(
            board, scope, feed, saved, nav,
            current = {
                latestBoard === board && latestFeed == feed && latestSaved == saved &&
                    QuickScope.from(latestApi, supplied?.routes) == scope
            },
            currentCard = { tile ->
                latestBoard === board && latestSaved == saved && latestApi === api &&
                    QuickScope.from(latestApi, latestFeed.routes) == scope &&
                    latestFeed.sameCard(feed, tile, scope)
            },
            change = { latestChange(it) }, save = { id, text -> latestSave(id, text) },
            draft = { bot, text -> latestDraft(bot, text) }, route = { latestRoute(it) }, action = LocalQuickAction.current
        )
        com.hqbot.android.FavoriteLauncherEffect(session)
        val focus = LocalFocusManager.current
        BackHandler(enabled = nav.canGoBack) { nav.back() }
        LaunchedEffect(nav.current) { focus.clearFocus() }
        LaunchedEffect(nav.status) {
            if (nav.status.isNotEmpty()) {
                delay(4000)
                nav.status = ""
            }
        }
        Column(
            modifier = Modifier.fillMaxSize().imePadding().onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when {
                    event.key == Key.Escape && nav.canGoBack -> { nav.back(); true }
                    event.key == Key.F && (event.isCtrlPressed || event.isMetaPressed) &&
                        nav.current == null && !board.locked -> {
                        nav.editing = false
                        nav.searching = true
                        true
                    }
                    else -> false
                }
            },
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            val error = nav.error.isNotEmpty()
            if (error || nav.status.isNotEmpty()) {
                Surface(color = if (error) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer,
                    shape = MaterialTheme.shapes.medium, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
                    Row(Modifier.fillMaxWidth().padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (error) nav.error else nav.status, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                            style = MaterialTheme.typography.bodyMedium)
                        ActionIcon("Dismiss notice", Icons.Rounded.Close) { nav.error = ""; nav.status = "" }
                    }
                }
            }
            val screen = nav.current
            if (board.locked) {
                val problem = if (state.flag("_quickDemo") && !scope.demo)
                    "This layout belongs to the demo. Switch to the Favorites data for this account."
                else "Favorites couldn’t read this layout. The original data is unchanged. Restore a valid copy to edit it."
                Hint(problem,
                    Modifier.padding(24.dp), error = true)
            } else key(screen) {
                when (screen) {
                    null -> FavoritesHome(session)
                    QuickScreen.Gallery -> FavoriteGallery(session)
                    QuickScreen.Layouts -> LayoutPicker(session)
                    QuickScreen.Pages -> ManagePages(session)
                    is QuickScreen.PageForm -> PageEditor(session, screen.before)
                    is QuickScreen.Setup -> FavoriteEditor(session, screen)
                    is QuickScreen.Review -> ReviewPanel(session, screen)
                    is QuickScreen.Ask -> AskPanel(session, screen.tile)
                    QuickScreen.Library -> PromptLibrary(session)
                    is QuickScreen.PromptForm -> PromptEditor(session, screen)
                    is QuickScreen.Reuse -> ReusePanel(session, screen)
                    is QuickScreen.SavedReplies -> SavedReplyPicker(session, screen.tile)
                }
            }
        }
        nav.confirm?.let { request ->
            ConfirmChange(request.title, request.text, request.action, { nav.confirm = null }) {
                nav.confirm = null
                request.accept()
            }
        }
    }
}
