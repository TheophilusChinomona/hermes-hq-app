package com.hqbot.android.tilecreation

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import com.hqbot.android.library.LibItem
import com.hqbot.android.library.LibLine
import com.hqbot.android.library.LibSurface
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TilePin
import com.hqbot.android.library.TileSize
import com.hqbot.android.library.TileWorkspace
import com.hqbot.android.library.validBot
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Own each review and its device-local journal for exactly one authenticated connection. */
@Composable
fun TileCreationHost(
    api: HqApi,
    onOpenChat: (TileRequestChat) -> Unit,
    store: TileCreationStore? = null,
    apiForBot: (String) -> HqApi? = { null },
    isCurrent: () -> Boolean = { true },
    sender: TilePromptSender? = null,
    content: @Composable () -> Unit
) {
    if (api.demo || api.accountId.isBlank() || !validBot(api.profile)) {
        content()
        return
    }
    val context = LocalContext.current.applicationContext
    val records = store ?: remember(context, api.accountId) { AndroidTileCreationStore(context, api.accountId) }
    val resolver by rememberUpdatedState(apiForBot)
    val active by rememberUpdatedState(isCurrent)
    val open by rememberUpdatedState(onOpenChat)
    key(api, api.accountId, api.profile, api.profiles.toList(), records, sender) {
        val engine = remember { TileCreation(api, records, { resolver(it) }, sender, { active() }) }
        CreationContent(engine, { open(it) }, content = content)
    }
}

internal val LocalTileBotNames = staticCompositionLocalOf<Map<String, String>> { emptyMap() }

@Composable internal fun botName(id: String): String {
    val label = LocalTileBotNames.current[id]?.takeIf { it.isNotBlank() }
        ?: if (id == "default") "Otto" else id.replaceFirstChar { it.uppercase() }
    return com.hqbot.android.library.safeLabel(label)
}

internal val LocalTileFlow = staticCompositionLocalOf<TileFlow?> { null }

@Composable
internal fun CreationContent(
    engine: TileCreation, onOpenChat: (TileRequestChat) -> Unit,
    sample: TileCreationFixture? = null, reopen: (() -> Unit)? = null,
    content: @Composable () -> Unit
) {
    val scope = rememberCoroutineScope()
    val latestOpen by rememberUpdatedState(onOpenChat)
    val flow = remember(engine) { TileFlow(engine, scope, { latestOpen(it) }, sample, reopen) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(flow, lifecycle) {
        fun update() = flow.foreground(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        val observer = LifecycleEventObserver { _, _ -> update() }
        lifecycle.addObserver(observer)
        update()
        onDispose {
            lifecycle.removeObserver(observer)
            flow.foreground(false)
        }
    }
    LaunchedEffect(flow, flow.refresh, flow.active) {
        if (!flow.active) return@LaunchedEffect
        flow.inbox = try {
            withContext(Dispatchers.IO) { engine.inbox() }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            TileInbox(emptyList(), true)
        }
    }
    CompositionLocalProvider(LocalTileFlow provides flow) {
        content()
        if (flow.active) flow.step?.let { TileCreationDialog(flow, it) }
    }
}

/**
 * In AddTile, obtain this beside 'val prompt = tiles.prompt'. For tab 0 use its presence to show
 * "Review request" and invoke it instead of copying or drafting. Keep the existing Live data and Files tabs.
 * The closure captures exactly what the person saw, including the current layout and chosen Bot.
 */
@Composable
internal fun tileRequestAction(
    tiles: TileWorkspace, board: TileBoard, bot: String, page: String, size: TileSize,
    format: String, description: String, onSubmitted: () -> Unit
): (() -> Unit)? {
    val flow = LocalTileFlow.current ?: return null
    val host = tiles.host
    return action@{
        if (host.busy || !flow.active || flow.step != null) return@action
        host.clearFocus()
        try {
            val target = TileTarget.new(board, bot, page, size, format)
            val draft = TileDraft(target, board.page(page).name, null, description) {
                if (tiles.prompt == description) tiles.prompt = ""
                onSubmitted()
            }
            flow.start(draft, tiles::afterCreation)
        } catch (problem: TileProblem) {
            host.problem(problem.message ?: BOARD_CHANGED)
        }
    }
}

/** Insert in TileMenu after the preview actions, inside the existing LibMenu content. */
@Composable
internal fun TileCreationMenuItems(tiles: TileWorkspace, board: TileBoard, pin: TilePin, dismiss: () -> Unit) {
    val flow = LocalTileFlow.current ?: return
    if (!board.canUseSource(pin)) return
    fun open(mode: TileOperation) {
        try {
            flow.start(TileDraft(TileTarget.existing(board, pin, mode), board.page(pin.page).name, pin, ""),
                tiles::afterCreation)
        } catch (problem: TileProblem) {
            tiles.host.problem(problem.message ?: BOARD_CHANGED)
        }
    }
    LibItem(TileOperation.Change.label, dismiss, Icons.Outlined.AutoAwesome, enabled = flow.active) {
        open(TileOperation.Change)
    }
    LibItem(TileOperation.Duplicate.label, dismiss, Icons.Outlined.ContentCopy,
        enabled = flow.active && board.revision != null && board.pins.size < 120) { open(TileOperation.Duplicate) }
}

/** Put this in TilesPage before the board rows. Works while the board itself is loading or offline. */
@Composable
internal fun TileCreationRequests(tiles: TileWorkspace) {
    val flow = LocalTileFlow.current ?: return
    TileInboxLine(flow, tiles::afterCreation)
}

private fun TileWorkspace.afterCreation(finish: TileFinish) {
    if (finish.revealPage) {
        owner = "all"
        search.close()
        select(finish.page)
    }
    refresh()
    host.message(finish.note)
}

@Composable
internal fun TileInboxLine(flow: TileFlow, refreshed: (TileFinish) -> Unit) {
    val inbox = flow.inbox ?: return
    val count = inbox.requests.size
    if (count == 0 && !inbox.unavailable) return
    val recent = inbox.requests.firstOrNull()
    val detail = when {
        inbox.unavailable -> "Couldn’t open all reminders on this device. Check again."
        recent == null -> "Check on this device"
        recent.saving.isNotEmpty() -> "Check the save · ${botName(recent.target.bot)}"
        recent.admission == null -> "Check delivery · ${botName(recent.target.bot)}"
        else -> "${recent.target.operation.label} · ${botName(recent.target.bot)}"
    }
    LibSurface(Modifier.testTag("tile.request.inbox")) {
        LibLine(if (count == 0) "Tile requests" else "Tile requests · $count", detail, Icons.Outlined.Inbox,
            enabled = flow.active && !flow.busy) { flow.openInbox(refreshed) }
    }
}

internal class TileDraft(
    val target: TileTarget, val pageName: String, val pin: TilePin?, description: String,
    val sent: () -> Unit = {}
) {
    var text by mutableStateOf(description)
    override fun toString() = "TileDraft"
}

internal sealed interface TileStep {
    class Edit(val draft: TileDraft) : TileStep
    class Send(val draft: TileDraft, val review: TileReview) : TileStep
    data object Inbox : TileStep
    class Request(val work: TileWork) : TileStep {
        var reply by mutableStateOf<TileReply?>(null)
        var query by mutableIntStateOf(0)
        var selected by mutableStateOf(emptySet<String>())
        var checking by mutableStateOf(false)
    }
    class Result(val review: TileResultReview) : TileStep
    class SampleChat(val request: Request, val pair: Pair<String, String?>) : TileStep
}

internal class TileFlow(
    val engine: TileCreation, private val scope: CoroutineScope, val open: (TileRequestChat) -> Unit,
    val sample: TileCreationFixture?, val reopen: (() -> Unit)?
) {
    var active by mutableStateOf(false)
        private set
    var step by mutableStateOf<TileStep?>(null)
        private set
    var inbox by mutableStateOf<TileInbox?>(null)
    var refresh by mutableIntStateOf(0)
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    private var completed: (TileFinish) -> Unit = {}
    private var task: Job? = null
    private var sequence = 0

    fun foreground(value: Boolean) {
        if (value) {
            engine.resumeReviews()
            active = true
            return
        }
        engine.suspendReviews()
        active = false
        sequence++
        task?.cancel()
        task = null
        val interrupted = busy
        busy = false
        // Never revive an approval, downloaded file or consumed send button on return.
        show(when (val current = step) {
            is TileStep.Edit -> if (interrupted && current.draft.pin == null) null else current
            is TileStep.Send -> if (interrupted) TileStep.Inbox else current.draft.pin?.let { TileStep.Edit(current.draft) }
            is TileStep.Result -> if (interrupted) TileStep.Inbox else TileStep.Request(current.review.reply.work)
            is TileStep.Request -> TileStep.Request(current.work)
            is TileStep.SampleChat -> TileStep.Request(current.request.work)
            else -> current
        })
        refresh++
    }

    fun stopWaiting() {
        if (!active) return
        foreground(false)
        show(null)
        foreground(true)
    }

    fun show(next: TileStep?) {
        error = null
        step = next
    }

    fun openInbox(refreshed: (TileFinish) -> Unit) {
        if (step != null || !active || busy) return
        completed = refreshed
        val single = inbox?.takeIf { !it.unavailable }?.requests?.singleOrNull()
        show(if (single == null) TileStep.Inbox else TileStep.Request(single))
    }

    fun start(draft: TileDraft, refreshed: (TileFinish) -> Unit) {
        if (busy || !active || step != null) return
        completed = refreshed
        show(TileStep.Edit(draft))
        if (draft.pin == null) prepare(draft)
    }

    fun prepare(draft: TileDraft) {
        val text = draft.text
        perform {
            val review = withContext(Dispatchers.IO) { engine.prepare(draft.target, text) }
            show(TileStep.Send(draft, review))
        }
    }

    fun send(review: TileStep.Send) {
        perform(onFailure = {
            show(TileStep.Edit(review.draft))
        }) {
            val work = withContext(Dispatchers.IO) { engine.send(review.review) }
            refresh++
            review.draft.sent()
            show(TileStep.Request(work))
        }
    }

    fun read(request: TileStep.Request, reply: TileReply.Files) {
        val paths = reply.paths.filter { it in request.selected }
        perform {
            val review = withContext(Dispatchers.IO) { engine.reviewFiles(reply, paths) }
            show(TileStep.Result(review))
        }
    }

    fun finish(result: TileStep.Result) {
        perform(onFailure = { show(TileStep.Inbox) }) {
            val done = withContext(Dispatchers.IO) { engine.finish(result.review) }
            refresh++
            show(null)
            completed(done)
        }
    }

    fun forget(work: TileWork, saved: Boolean) {
        perform {
            withContext(Dispatchers.IO) { engine.dismiss(work) }
            refresh++
            show(null)
            if (saved) completed(TileFinish(work.target.page, "Found the saved tile on the board."))
        }
    }

    fun openChat(request: TileStep.Request) {
        perform {
            val chat = withContext(Dispatchers.IO) { engine.openChat(request.work) }
            if (sample != null) {
                val pair = sample.chat(chat.sessionId) ?: throw TileProblem(BAD_REPLY)
                show(TileStep.SampleChat(request, pair))
            } else {
                open(chat)
                show(null)
            }
        }
    }

    private fun perform(onFailure: () -> Unit = {}, action: suspend () -> Unit) {
        if (busy || !active) return
        busy = true
        error = null
        val id = ++sequence
        // Send, dismiss the editor and present progress on the same UI dispatcher.
        // The gateway and local journal have their own IO boundaries.
        task = scope.launch(Dispatchers.Main.immediate) {
            try {
                action()
            } catch (cancel: CancellationException) {
                if (sequence == id) {
                    refresh++
                    if (step is TileStep.Send || step is TileStep.Result) show(TileStep.Inbox) else onFailure()
                    error = "The connection was interrupted. Check Tile requests before continuing."
                }
                throw cancel
            } catch (failure: Exception) {
                if (sequence == id) {
                    refresh++
                    onFailure()
                    error = (failure as? TileProblem)?.message ?: READ_ERROR
                }
            } finally {
                if (sequence == id) busy = false
            }
        }
    }
}
