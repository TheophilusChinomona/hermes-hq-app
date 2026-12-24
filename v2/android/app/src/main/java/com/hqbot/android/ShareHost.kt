package com.hqbot.android

import android.app.KeyguardManager
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.hqbot.android.sharein.ShareReview
import com.hqbot.android.sharein.SharedFile
import kotlinx.coroutines.CancellationException

@Composable
internal fun ShareHost(m: HqModel, opening: ShareDraft) {
    val owner = m.account ?: return
    val lock = LocalContext.current.getSystemService(KeyguardManager::class.java)
    key(owner.key, opening) {
        var existing by remember { mutableStateOf<Set<String>?>(null) }
        var failed by remember { mutableStateOf(false) }
        val busy by opening.review.working
        val host = LocalLifecycleOwner.current.lifecycle
        val lifecycle by host.currentStateAsState()
        val enabled = lifecycle == Lifecycle.State.RESUMED && m.inForeground && !lock.isDeviceLocked
        val files = remember { opening.files.map { SharedFile(it.name, it.mime) } }
        LaunchedEffect(owner.key) {
            try { existing = m.storedDraftKeys(owner.key) }
            catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { failed = true }
        }
        val cancel = { if (!busy) m.dismissShare(opening) }
        // A recreated Activity can compose this dialog before ON_RESUME. Read the host
        // directly at each authorization check, without capturing that first frame.
        fun current() = host.currentState == Lifecycle.State.RESUMED && m.share === opening &&
            m.account == owner && m.inForeground && !lock.isDeviceLocked &&
            !m.credentialsForm && !m.switching && !m.readOnly

        Dialog(onDismissRequest = cancel, properties = DialogProperties(usePlatformDefaultWidth = false,
            securePolicy = SecureFlagPolicy.SecureOn, dismissOnClickOutside = false,
            dismissOnBackPress = !busy, decorFitsSystemWindows = false)) {
            Surface(Modifier.fillMaxSize()) {
                Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).imePadding(),
                    contentAlignment = Alignment.Center) {
                    val stored = existing
                    when {
                        failed || m.readOnly -> EmptyState("Can’t add this draft",
                            if (failed) "Open HQ to check your saved drafts and try sharing again."
                            else "This gateway is read-only.", "Cancel", cancel)
                        stored == null -> CircularProgressIndicator()
                        else -> {
                            val targets = m.shareDirectory(stored)
                            // Freeze the canonical Bot Chat behind each row, even if the roster refreshes.
                            val identities = opening.review.identities
                            val visible = targets.filter { target ->
                                val recipient = target.recipient
                                identities.getOrPut(recipient.profile to recipient.chat) { target.thread.key } == target.thread.key
                            }
                            // A trip to another app must not reset edits, restore deselected photos or
                            // silently move a chosen Bot Chat to a different conversation.
                            val privacy = if (enabled) Modifier else Modifier.alpha(0f).clearAndSetSemantics {}
                            Column(Modifier.widthIn(max = 1024.dp).fillMaxSize().then(privacy)) {
                                if (m.shareFailure.isNotEmpty())
                                    Text(m.shareFailure, Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                                        color = MaterialTheme.colorScheme.error)
                                Box(Modifier.fillMaxWidth().weight(1f)) {
                                    ShareReview(owner.name, opening.review, files, visible.map { it.recipient },
                                        current = { current() }, onInsert = submit@{ value ->
                                            val target = visible.singleOrNull { it.recipient == value.recipient } ?: return@submit false
                                            fun stillSelected() = current() && m.shareDirectory(stored).singleOrNull {
                                                it.recipient == value.recipient
                                            }?.thread?.key == target.thread.key
                                            if (!stillSelected()) return@submit false
                                            m.insertShare(opening, target, value, ::stillSelected)
                                        }, onCancel = cancel)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
