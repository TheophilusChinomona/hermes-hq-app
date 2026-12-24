package com.hqbot.android.personal

import android.app.KeyguardManager
import android.content.Context
import android.os.PowerManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner

/**
 * Host inside the composer sheet, keyed by originating chat/account and its Device Access grant.
 * current must still identify that visit. onDraft accepts the exact preview on Insert and returns
 * true to dismiss, false to keep editing. Keep demo callbacks in memory. See PersonalOutcome for
 * the complete set of activity labels. Tool approvals and reviews are never saved here.
 */
@Composable
fun PersonalTool(
    tool: String,
    demo: Boolean,
    current: () -> Boolean,
    onEvent: (String) -> Unit,
    onDraft: (String) -> Boolean,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    if (!current() || tool !in listOf("clock", "movement", "music")) {
        PersonalFrame("Personal tools", demo, onBack = onClose) {
            Notice("This tool is no longer available. Return to Personal tools and check Device Access.", true)
            PersonalButton("Back to personal tools", onClick = onClose)
        }
        return
    }
    key(tool, demo, context, lifecycle) {
        val isCurrent by rememberUpdatedState(current)
        val report by rememberUpdatedState(onEvent)
        val draft by rememberUpdatedState(onDraft)
        val dismiss by rememberUpdatedState(onClose)
        val visit = remember {
            PersonalVisit(
                demo, current = { isCurrent() },
                foreground = {
                    lifecycle.currentState == Lifecycle.State.RESUMED && (demo || context.unlocked())
                },
                onEvent = { report(it) }, onDraft = { draft(it) }, onClose = { dismiss() },
            )
        }
        DisposableEffect(visit) { onDispose { visit.dispose() } }
        when (tool) {
            "clock" -> ClockEditor(visit)
            "movement" -> MovementTool(visit)
            "music" -> MusicEditor(visit)
            else -> Unit
        }
    }
}

private fun Context.unlocked(): Boolean {
    return try {
        val keyguard = getSystemService(KeyguardManager::class.java) ?: return false
        getSystemService(PowerManager::class.java)?.isInteractive == true &&
            !keyguard.isKeyguardLocked && !keyguard.isDeviceLocked
    } catch (_: RuntimeException) {
        false
    }
}

@Composable
internal fun PersonalFrame(
    title: String,
    demo: Boolean,
    backLabel: String = "Back to personal tools",
    onBack: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    BackHandler(onBack = onBack)
    key(title) {
        val mode = LocalInputModeManager.current
        val focus = remember { FocusRequester() }
        val scroll = rememberScrollState()
        BoxWithConstraints(
            Modifier.fillMaxWidth().navigationBarsPadding().imePadding()
                .semantics { paneTitle = title }
                .onPreviewKeyEvent {
                    if (it.key != Key.Escape) false else {
                        if (it.type == KeyEventType.KeyUp) onBack()
                        true
                    }
                },
            contentAlignment = Alignment.TopCenter,
        ) {
            val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
            val compact = maxHeight < (280 * scale).dp || maxWidth < (250 * scale).dp
            Column(
                Modifier.widthIn(max = 620.dp).fillMaxWidth().heightIn(max = 920.dp)
                    .then(if (compact) Modifier.verticalScroll(scroll) else Modifier)
            ) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 4.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    IconButton(onClick = onBack, modifier = Modifier.focusRequester(focus)) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, backLabel)
                    }
                    Column(Modifier.weight(1f)) {
                        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                        if (demo) Text(
                            "Demo · Fictional data only",
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                }
                Column(
                    Modifier.fillMaxWidth().then(if (compact) Modifier else Modifier.verticalScroll(scroll))
                        .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    content = content,
                )
            }
            LaunchedEffect(focus) {
                if (mode.inputMode == InputMode.Keyboard) focus.requestFocus()
            }
        }
    }
}

@Composable
internal fun PersonalButton(label: String, primary: Boolean = false, onClick: () -> Unit) {
    val size = Modifier.fillMaxWidth().heightIn(min = 48.dp)
    val shape = RoundedCornerShape(12.dp)
    if (primary) {
        Button(onClick = onClick, modifier = size, shape = shape) { Text(label, textAlign = TextAlign.Center) }
    } else {
        OutlinedButton(onClick = onClick, modifier = size, shape = shape) { Text(label, textAlign = TextAlign.Center) }
    }
}

@Composable
internal fun Hint(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun Notice(text: String, problem: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        shape = RoundedCornerShape(12.dp),
        color = if (problem) colors.errorContainer else colors.secondaryContainer,
        contentColor = if (problem) colors.onErrorContainer else colors.onSecondaryContainer,
    ) {
        Text(text, Modifier.padding(12.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun ReviewCard(reviewed: String) {
    Surface(
        Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = MaterialTheme.colorScheme.onSurface,
    ) {
        Text(reviewed, Modifier.padding(16.dp), style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
internal fun InsertButton(visit: PersonalVisit, reviewed: String, primary: Boolean = false) {
    var refused by remember(reviewed) { mutableStateOf(false) }
    Hint("Insert adds the text above to your chat draft. You choose when to send it.")
    if (refused) Notice("Couldn’t insert the text. Check that the original chat is still open and try again.", true)
    PersonalButton("Insert", primary) {
        refused = !visit.insert(reviewed)
    }
}
