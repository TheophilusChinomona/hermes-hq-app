package com.hqbot.android.profiles

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Inner detail of Settings → Bot Profiles. The caller keeps its chat and navigation stack. */
@Composable
fun ProfileManager(
    api: HqApi,
    protectedProfiles: Set<String>,
    onChanged: () -> Unit,
    onClose: () -> Unit,
) = ProfileManager(api, protectedProfiles, onChanged, onClose, onDemoChange = {})

/**
 * Supply a remembered demoState to keep a fictional roster across visits. Only onDemoChange
 * runs in demo. In live mode onIdentityChanged(old, newOrNull) precedes onChanged after a
 * verified rename or deletion, for account-scoped local bookkeeping in the host.
 */
@Composable
fun ProfileManager(
    api: HqApi,
    protectedProfiles: Set<String>,
    onChanged: () -> Unit,
    onClose: () -> Unit,
    onDemoChange: (DemoProfileChange) -> Unit,
    demoState: ProfileDemoState? = null,
    onIdentityChanged: ((String, String?) -> Unit)? = null,
    duplicateProfile: String? = null,
    deleteProfile: String? = null,
) {
    val boundApi by rememberUpdatedState(api)
    val protectedNow by rememberUpdatedState(protectedProfiles)
    val changed by rememberUpdatedState(onChanged)
    val mirror by rememberUpdatedState(onDemoChange)
    val identity by rememberUpdatedState(onIdentityChanged)
    key(api, api.accountId, api.profile, api.demo, demoState, duplicateProfile, deleteProfile) {
        val scope = rememberCoroutineScope()
        val state = remember {
            val session = ProfileSession(api, { protectedNow }, demoState ?: ProfileDemoState()) { boundApi === api }
            ProfileManagerState(session, scope, duplicateProfile, deleteProfile) { change, event ->
                if (event != null) {
                    mirror(event)
                } else {
                    when (change) {
                        is ProfileChange.Rename -> identity?.invoke(change.target.id, change.next)
                        is ProfileChange.Delete -> identity?.invoke(change.target.id, null)
                        else -> Unit
                    }
                    changed()
                }
            }
        }
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        DisposableEffect(lifecycle, state) {
            val listener = LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_PAUSE) state.clearApproval()
            }
            lifecycle.addObserver(listener)
            onDispose { lifecycle.removeObserver(listener) }
        }
        LaunchedEffect(state) { state.refresh() }
        ProfileManagerContent(state, onClose)
    }
}

internal class ProfileManagerState(
    val session: ProfileSession,
    private val scope: CoroutineScope,
    private val duplicateProfile: String? = null,
    val deleteProfile: String? = null,
    private val committed: (ProfileChange, DemoProfileChange?) -> Unit,
) {
    var directory by mutableStateOf(ProfileDirectory(emptyList()))
        private set
    var query by mutableStateOf("")
    var selected by mutableStateOf<String?>(null)
        private set
    var draft by mutableStateOf<ProfileChange?>(null)
        private set
    private var initial: ProfileChange? = null
    var review by mutableStateOf<ProfileReview?>(null)
        private set
    var confirmation by mutableStateOf("")
    var costWarning by mutableStateOf<String?>(null)
        private set
    var uncertain by mutableStateOf<ProfileResult.Unconfirmed?>(null)
        private set
    var discard by mutableStateOf(false)
    var status by mutableStateOf<String?>(null)
        private set
    var notice by mutableStateOf<String?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    val busy get() = status != null
    val inDirectory get() = selected == null && draft == null
    val title get() = when {
        uncertain != null -> "Check result"
        review != null -> if (costWarning != null) "Review model cost" else "Review changes"
        draft != null -> draft?.screenTitle.orEmpty()
        selected != null -> "Profile details"
        else -> "Manage profiles"
    }

    private fun runOnce(label: String, block: suspend () -> Unit) {
        if (busy) return
        status = label
        error = null
        notice = null
        scope.launch {
            try {
                block()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: ProfileIssue) {
                clearApproval()
                error = failure.explanation
                if (draft == null) directory = directory.copy(readOnlyReason = "Refresh to verify the profiles.")
            } catch (_: Exception) {
                clearApproval()
                error = "Couldn’t verify the result. Refresh Bot Profiles before continuing."
                directory = directory.copy(readOnlyReason = "Refresh to verify the profiles.")
            } finally {
                status = null
            }
        }
    }

    fun refresh() {
        if (!inDirectory) return
        runOnce("Checking profiles…") {
            directory = session.read()
            if (deleteProfile != null) {
                val target = directory.find(deleteProfile) ?: throw ProfileIssue(STALE_BOT)
                val change = ProfileChange.Delete(target)
                initial = change
                draft = change
                error = change.problem(directory, session.policy())
                if (error == null) review = session.review(directory, change)
            } else if (duplicateProfile != null) {
                val source = directory.find(duplicateProfile) ?: throw ProfileIssue(STALE_BOT)
                if (source.id !in session.policy().localNames && !session.demo) throw ProfileIssue(STALE_BOT)
                val change = duplicateRequest(source)
                change.problem(directory, session.policy())?.let { throw ProfileIssue(it) }
                initial = change
                draft = change
            }
        }
    }

    private fun duplicateRequest(bot: ManagedBot) = ProfileChange.Create(
        suggestCopy(bot.id, directory.taken(session.policy())), ProfileTemplate.Blank,
        source = bot, description = bot.description, duplicate = true,
    )

    fun duplicate(bot: ManagedBot) = start(duplicateRequest(bot))

    fun open(bot: ManagedBot) {
        if (busy) return
        selected = bot.id
        notice = null
        error = null
    }

    fun start(change: ProfileChange) {
        if (busy || draft != null) return
        notice = null
        error = null
        initial = change
        draft = change
        if (change is ProfileChange.Delete) reviewDraft()
    }

    fun edit(next: ProfileChange) {
        if (busy || review != null || uncertain != null || draft == null) return
        draft = next
        error = null
    }

    fun reviewDraft() {
        val change = draft ?: return
        if (busy || uncertain != null || review != null) return
        error = change.problem(directory, session.policy())
        if (error == null) review = session.review(directory, change)
    }

    fun refreshEdit() {
        val change = draft as? ProfileChange.Edit ?: return
        if (review != null || uncertain != null) return
        runOnce("Checking this Bot…") {
            val latest = session.read()
            val updated = change.refreshFrom(directory, latest, session.policy())
            directory = latest
            initial = ProfileChange.Edit(updated.target)
            draft = updated
            notice = if (updated.titleChanged || updated.descriptionChanged)
                "Your edits are still here. Review them against the latest saved profile."
            else "The saved profile already matches your edits."
        }
    }

    fun clearApproval() {
        review = null
        confirmation = ""
        costWarning = null
    }

    fun submit() {
        val approved = review ?: return
        val typed = confirmation
        if (busy || approved.change != draft || uncertain != null) return
        runOnce(if (session.demo) "Updating demo…" else "Checking and saving…") {
            val result = session.submit(approved, typed) { review === approved && draft == approved.change }
            accept(result, approved.change)
        }
    }

    private fun accept(result: ProfileResult, change: ProfileChange) {
        clearApproval()
        when (result) {
            is ProfileResult.CostReview -> {
                review = result.review
                costWarning = result.warning
            }
            is ProfileResult.Unconfirmed -> {
                uncertain = result
                directory = result.directory ?: directory.copy(readOnlyReason = "Refresh to verify the profiles.")
            }
            is ProfileResult.Saved -> {
                directory = result.directory
                clearDraft()
                selected = change.resultId
                notice = when (change) {
                    is ProfileChange.Create -> when {
                        session.demo -> "Created @${change.handle} in this demo."
                        result.stylePending -> "Created @${change.handle}. Couldn’t verify its appearance. Check Bot Info and provider access."
                        else -> "Created @${change.handle}. Check provider access in Bot Info before chatting."
                    }
                    is ProfileChange.Edit -> "Saved the Bot’s profile."
                    is ProfileChange.Transfer -> "Updated the default model for @${change.target?.id}."
                    is ProfileChange.Rename -> "Changed @${change.target.id} to @${change.next}."
                    is ProfileChange.Delete -> "Deleted @${change.target.id}."
                }
                committed(change, result.demoChange)
            }
        }
    }

    fun checkResult() {
        val pending = uncertain ?: return
        val change = draft ?: return
        runOnce("Checking the directory…") {
            if (pending.receipt == null) {
                val latest = session.read()
                directory = latest
                uncertain = pending.copy(directory = latest)
            } else {
                accept(session.checkResult(pending.receipt), change)
            }
        }
    }

    fun clearDraft() {
        clearApproval()
        initial = null
        draft = null
        uncertain = null
        error = null
        discard = false
    }

    fun discardDraft(close: () -> Unit) {
        clearDraft()
        if (deleteProfile != null || duplicateProfile != null && selected == null) close()
    }

    fun back(close: () -> Unit) {
        when {
            busy && draft != null -> return
            discard -> discard = false
            uncertain != null -> {
                clearDraft()
                selected = null
                notice = "The last change is unconfirmed. Check the directory before trying again."
            }
            review != null && draft !is ProfileChange.Delete -> clearApproval()
            draft != initial -> discard = true
            draft != null -> discardDraft(close)
            duplicateProfile != null || deleteProfile != null -> close()
            selected != null -> {
                selected = null
                notice = null
                error = null
            }
            query.isNotEmpty() -> query = ""
            else -> close()
        }
    }
}

@Composable
private fun ProfileManagerContent(state: ProfileManagerState, onClose: () -> Unit) {
    val focus = LocalFocusManager.current
    val inputMode = LocalInputModeManager.current
    val backFocus = remember { FocusRequester() }
    val listState = rememberLazyListState()
    val back = {
        focus.clearFocus()
        state.back(onClose)
    }
    LaunchedEffect(state.title) {
        if (inputMode.inputMode == InputMode.Keyboard && !state.busy) backFocus.requestFocus()
    }
    BackHandler(enabled = !state.discard, onBack = back)
    Surface(
        modifier = Modifier.fillMaxSize().imePadding().onPreviewKeyEvent { event ->
            if (event.key != Key.Escape || state.discard) false
            else {
                if (event.type == KeyEventType.KeyUp) back()
                true
            }
        },
    ) {
        Box(contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 680.dp).fillMaxSize()) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    IconButton(
                        onClick = back,
                        modifier = Modifier.focusRequester(backFocus),
                        enabled = !state.busy || state.draft == null,
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back")
                    }
                    val title = state.title
                    Text(
                        title,
                        modifier = Modifier.weight(1f).semantics {
                            heading()
                            paneTitle = title
                        },
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.titleLarge,
                    )
                    if (state.inDirectory) {
                        IconButton(onClick = state::refresh, enabled = !state.busy) {
                            Icon(Icons.Outlined.Refresh, "Refresh Bot profiles")
                        }
                    }
                }
                HorizontalDivider()
                val draft = state.draft
                val bot = state.selected?.let(state.directory::find)
                when {
                    draft != null -> ProfileWorkflow(state, draft, back)
                    state.deleteProfile != null -> Column(Modifier.padding(20.dp)) {
                        state.status?.let { ProfileNote(it) }
                        state.error?.let { ProfileNote(it, error = true) }
                        state.notice?.let { ProfileNote(it) }
                    }
                    bot != null -> ProfileDetails(state, bot)
                    else -> ProfileBrowser(state, listState)
                }
            }
        }
    }
    if (state.discard) {
        AlertDialog(
            onDismissRequest = { state.discard = false },
            title = { Text("Discard profile changes?") },
            text = { Text("Your edits on this device haven’t been saved.") },
            confirmButton = {
                TextButton(onClick = { state.discardDraft(onClose) }) {
                    Text("Discard changes", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { TextButton(onClick = { state.discard = false }) { Text("Keep editing") } },
        )
    }
}
