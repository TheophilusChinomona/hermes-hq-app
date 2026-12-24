@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package com.hqbot.android

import android.Manifest
import android.content.pm.PackageManager
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.GraphicEq
import androidx.compose.material.icons.rounded.KeyboardVoice
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.memorecorder.MemoHold
import com.hqbot.android.memorecorder.memoDrag
import kotlinx.coroutines.delay

internal const val TALK_TIP_SEEN = "seenTalkTip"

internal fun ThreadRef.supportsVoice(bot: Bot?): Boolean {
    if (archived || explicitlyRestricted || origin != null || planChat != null) return false
    if (bot != null && bot.key != profile) return false
    val primary = !fresh && bot?.primaryChat == sid
    if (primary && bot?.primaryRestricted == true) return false
    return !hidden || fresh || primary
}

internal fun HqModel.canOfferCall(ref: ThreadRef) = !readOnly && engine != Engine.OPENCLAW &&
    ref.supportsVoice(bot) && online

/** Keep voice options in this chat, including its per-Bot model choice. */
@Composable
internal fun ComposerWaveform(
    m: HqModel, bot: Bot, call: (() -> Unit)?, dictate: () -> Unit, memo: () -> Unit,
) {
    val enabled = call != null
    key(m.account?.key, m.selected?.key, enabled) {
        var options by remember { mutableStateOf(false) }
        var model by remember { mutableStateOf(false) }
        var help by remember { mutableStateOf(false) }
        val feedback = LocalHapticFeedback.current
        Box(contentAlignment = Alignment.Center) {
            Box(Modifier.size(48.dp).clip(CircleShape)
                .testTag(if (enabled) "composer.talk" else "composer.memo")
                .combinedClickable(role = Role.Button, onClick = call ?: memo,
                    onLongClickLabel = if (enabled) "Voice options" else null,
                    onLongClick = if (enabled) ({
                        feedback.performHapticFeedback(HapticFeedbackType.LongPress)
                        options = true
                    }) else null),
                contentAlignment = Alignment.Center) {
                Box(Modifier.size(38.dp).background(ink, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.GraphicEq, if (enabled) "Voice call" else "Voice memo",
                        Modifier.size(21.dp), tint = MaterialTheme.colorScheme.surface)
                }
            }
            if (call != null) {
                val close = { options = false }
                DropdownMenu(options, close, modifier = Modifier.testTag("voice.options")) {
                    Choice("Start voice conversation", close, call)
                    Choice("Voice model", close) { model = true }
                    ReadRepliesChoice(m)
                    Choice("Dictate", close, dictate)
                    Choice("How voice works", close) { help = true }
                    if (m.origin == null && m.pages.any { it.id == "voice" })
                        Choice("Voice settings", close) { m.navigate("voice") }
                }
            }
        }
        if (model) VoiceModelPicker(m, bot) { model = false }
        if (help) AlertDialog(onDismissRequest = { help = false },
            title = { Text("How voice works") },
            text = { Text("Tap the waveform to choose a call mode and review microphone access. " +
                "Live services may charge for calls.\n\nTap the mic to dictate text. Hold it to record a memo. " +
                "Slide left to cancel or up to keep recording hands-free.\n\n" +
                if (m.prefs.optBoolean(SEND_MEMO_ON_RELEASE))
                    "If the recorder shows a recipient, release to send. Otherwise, release to review."
                else "Release to review. You can turn on Send Memo on Release in Voice settings.") },
            confirmButton = { TextButton(onClick = { help = false }) { Text("Done") } })
    }
}

/** Tap still dictates. A long press belongs to this account and chat until lift. */
@Composable
internal fun ComposerMic(
    m: HqModel, dictate: () -> Unit, openRecorder: () -> Unit, start: (MemoHold) -> Unit,
) {
    val context = LocalContext.current
    val feedback = LocalHapticFeedback.current
    val width = LocalConfiguration.current.screenWidthDp.toFloat()
    val account = m.account?.key
    val thread = m.selected
    val allowed = thread != null && !m.readOnly && thread.supportsVoice(m.bot) &&
        m.draft().recording == null
    val begin by rememberUpdatedState<(Boolean) -> MemoHold?> { touch ->
        if (!allowed || account == null || m.account?.key != account ||
            m.selected?.key != thread.key || !m.inForeground || m.nav.page != "conversation" ||
            m.activeMemo != null || m.dictating || m.switching || m.share != null || m.activeQuestion != null ||
            m.pendingPicker != null || m.pendingExit != null || m.changing || m.chat?.running == true ||
            m.draft().uncertain || m.loading[thread.key] == true || m.sending[thread.key] == true ||
            thread.key in m.transfers) null
        else {
            val permitted = m.engine == Engine.DEMO ||
                context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            if (!touch || !permitted) {
                // A permission request always starts from a separate Record press.
                openRecorder()
                null
            } else MemoHold(m.memoReleaseTarget()).also(start)
        }
    }
    val gesture = if (!allowed) Modifier else Modifier
        .semantics { onLongClick("Record a voice memo") { begin(false); true } }
        .pointerInput(account, thread?.key) {
            awaitEachGesture {
                // Share the initial down with the Dictate button. Begin the timeout
                // in Main so its consumption of that same down can't cancel the hold.
                val down = awaitFirstDown(requireUnconsumed = false)
                if (down.type != PointerType.Touch && down.type != PointerType.Stylus) return@awaitEachGesture
                val press = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
                if (press.id != down.id) return@awaitEachGesture
                val hold = begin(true)
                feedback.performHapticFeedback(HapticFeedbackType.LongPress)
                var released = false
                var dx = 0f
                var dy = 0f
                try {
                    // Consume the up even if the recorder requires permission. A hold
                    // must never also fire the Dictate button's ordinary click.
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        val invalid = change.isConsumed || event.changes.any { it.id != down.id && it.pressed }
                        change.consume()
                        if (invalid) break
                        // Closing the keyboard moves the composer. Only movement of
                        // the finger can lock or cancel the recording.
                        val delta = change.position - change.previousPosition
                        dx += delta.x / density
                        dy += delta.y / density
                        hold?.move(memoDrag(width, dx, dy))
                        if (!change.pressed) {
                            released = true
                            break
                        }
                    }
                } finally {
                    hold?.finish(interrupted = !released)
                }
            }
        }
    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.size(38.dp).controlPlate(m.prefs.optBoolean("contrast")))
        IconButton(dictate, modifier = Modifier.testTag("composer.mic").then(gesture)) {
            Icon(Icons.Rounded.KeyboardVoice, "Dictate")
        }
    }
}

@Composable
internal fun TalkTip(m: HqModel, bot: Bot, available: Boolean) {
    val owner = m.account?.key
    val chat = m.selected?.key
    var visible by remember(owner, chat) { mutableStateOf(false) }
    val offer = available && m.inForeground && m.prefs.optBoolean(IN_APP_TIPS, true) &&
        WindowInsets.ime.getBottom(LocalDensity.current) == 0
    LaunchedEffect(owner, chat, offer) {
        if (offer && !m.prefs.optBoolean(TALK_TIP_SEEN)) {
            delay(1800)
            if (m.account?.key == owner && m.selected?.key == chat && !m.prefs.optBoolean(TALK_TIP_SEEN)) {
                visible = true
                m.set(TALK_TIP_SEEN, true)
            }
        }
    }
    if (!visible || !offer) return
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag("memo.tip")
        .controlPlate(m.prefs.optBoolean("contrast"), MaterialTheme.shapes.large)
        .padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Rounded.GraphicEq, null, tint = accent)
        Column(Modifier.weight(1f).padding(10.dp)) {
            Text("Talk with " + bot.name, style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (m.prefs.optBoolean(SEND_MEMO_ON_RELEASE))
                "Tap the waveform for a call. Hold the mic to record and check the recipient before releasing."
            else "Tap the waveform for a call. Hold the mic to record a memo and release to review.",
                style = MaterialTheme.typography.bodySmall, color = muted)
        }
        IconButton({ visible = false }, modifier = Modifier.testTag("memo.tip.close")) {
            Icon(Icons.Rounded.Close, "Dismiss voice tip", tint = muted)
        }
    }
}
