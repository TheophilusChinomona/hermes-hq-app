package com.hqbot.android.viewer

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.PanTool
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material.icons.outlined.StopCircle
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp

@Composable
internal fun Watching(session: ViewerSession, onStop: () -> Unit) {
    val state = session.state
    val lens = remember(session, state.watch?.tab) { StageLens() }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val beside = maxWidth >= 880.dp || (maxWidth >= 500.dp && maxWidth > maxHeight * 1.1f)
        val sideWidth = (maxWidth * .36f).coerceIn(222.dp, 360.dp)
        val toolHeight = maxHeight * .53f
        val scrollAll = (if (beside) maxHeight else toolHeight) < 156.dp * LocalDensity.current.fontScale
        if (beside) {
            Row(Modifier.fillMaxSize()) {
                ViewerStage(Modifier.weight(1f).fillMaxHeight(), session, state, lens)
                ViewerTools(
                    Modifier.width(sideWidth).fillMaxHeight(),
                    session, state, lens, scrollAll, onStop,
                )
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                ViewerStage(Modifier.weight(1f).fillMaxWidth(), session, state, lens)
                ViewerTools(
                    Modifier.fillMaxWidth().heightIn(max = toolHeight),
                    session, state, lens, scrollAll, onStop,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ViewerTools(
    modifier: Modifier,
    session: ViewerSession,
    state: ViewerState,
    lens: StageLens,
    scrollAll: Boolean,
    onStop: () -> Unit,
) {
    val target = session.target
    val phase = state.control.phase
    val image = IntSize(state.width, state.height)
    val scroll = key(phase.needsRelease) { rememberScrollState() }
    val whole = if (scrollAll) modifier.verticalScroll(scroll) else modifier
    Column(whole.padding(horizontal = 12.dp)) {
        Row(
            Modifier.fillMaxWidth().padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                if (phase == Control.Held) Icons.Outlined.PanTool else Icons.Outlined.Visibility,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
            )
            Column(Modifier.weight(1f)) {
                Text(
                    target.name + if (target.demo) " · Demo" else "",
                    style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(
                    when (phase) {
                        Control.ViewOnly, Control.Available -> "View only"
                        Control.Other -> "Another viewer has control"
                        Control.Requesting -> "Waiting for control…"
                        Control.Held -> "You have control"
                        Control.Releasing -> "Giving control back…"
                    },
                    modifier = Modifier.testTag("viewer.control").semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            ViewerIcon(Icons.Outlined.StopCircle, "Stop viewing", "viewer.stop", click = onStop)
        }
        HorizontalDivider()
        val body = if (scrollAll) Modifier else Modifier.weight(1f, fill = false).verticalScroll(scroll)
        Column(
            body.padding(vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                when (phase) {
                    Control.Held -> Button(
                        onClick = session::give,
                        modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.give"),
                    ) { Text("Give back") }
                    Control.Requesting -> OutlinedButton(
                        onClick = session::give,
                        modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.cancel"),
                    ) { Text("Cancel request") }
                    Control.Available -> OutlinedButton(
                        onClick = session::take,
                        enabled = state.hasPicture && !state.switching,
                        modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.take"),
                    ) { Text("Take control") }
                    else -> Unit
                }
                ZoomControls(lens, image, state.hasPicture)
            }
            val watch = state.watch
            state.message?.let { StatusText(it) }
            when {
                watch?.inputBlocked == true -> Caption("A protected field or page dialog is open. Handle it on the gateway.")
                watch?.dialog != null && phase != Control.Held -> Caption("The page is waiting for an answer. Take control to respond.")
                state.screen?.inputNotice != null -> Caption(state.screen.inputNotice)
                phase == Control.ViewOnly && state.hasPicture -> Caption("This connection allows viewing only.")
                watch?.asking == true && phase == Control.Available -> Caption("This Bot needs your attention in its browser.")
            }
            val stamp = state.inputTarget
            if (stamp != null && target.browser && watch != null && !session.api.readOnly) {
                WatchKeyboard(session, stamp, watch)
            }
            if (stamp != null && watch?.dialog == null) {
                if (!target.browser && !session.api.readOnly) ViewerKeyboard(session, stamp)
                Caption("Tap the picture or use the arrow keys to position the pointer. Choose Click or press Enter on the picture.")
                FlowRow(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    for (action in ManualAction.entries) {
                        if (action.navigation && !target.browser) continue
                        key(action, stamp) {
                            val placed = lens.visible(image)
                            val usesPointer = action == ManualAction.Click || action == ManualAction.Up || action == ManualAction.Down
                            OutlinedButton(
                                onClick = {
                                    if (!usesPointer || lens.visible(image)) session.command(action, lens.cursor, stamp)
                                },
                                enabled = !usesPointer || placed,
                                modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.input.${action.name.lowercase()}"),
                            ) { Text(action.label) }
                        }
                    }
                }
                if (!lens.visible(image)) Caption("Tap the visible picture to reposition the pointer.")
            } else if (watch != null && !phase.needsRelease) {
                BrowserTabs(watch, state.switching, target.name, session::tab)
            }
            state.studio?.let {
                Caption(it.summary, Modifier.testTag("viewer.proof").semantics { liveRegion = LiveRegionMode.Polite })
            }
            if (state.hasPicture) {
                val zoom = if (phase == Control.Held) "Pinch to zoom." else "Pinch or double-tap to zoom."
                Caption("${image.width} × ${image.height} · $zoom Drag to pan.")
            }
            if (target.demo) {
                TextButton(
                    onClick = { session.stop("Demo disconnected. Open the viewer to try again.", error = true) },
                    modifier = Modifier.testTag("viewer.demo.disconnect"),
                ) { Text("Simulate disconnect") }
            }
        }
    }
}

@Composable
private fun ZoomControls(lens: StageLens, image: IntSize, ready: Boolean) {
    Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
        ViewerIcon(Icons.Outlined.Remove, "Zoom out", "viewer.zoom.out", ready && lens.transform.zoom > 1f) {
            lens.zoom(image, -.5f)
        }
        TextButton(
            onClick = lens::fit,
            enabled = ready,
            modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.fit")
                .semantics { contentDescription = "Fit to screen, ${lens.percent} percent" },
        ) { Text(if (lens.transform.zoom == 1f) "Fit" else "${lens.percent}%") }
        ViewerIcon(Icons.Outlined.Add, "Zoom in", "viewer.zoom.in", ready && lens.transform.zoom < 4f) {
            lens.zoom(image, .5f)
        }
    }
}

@Composable
private fun BrowserTabs(watch: WatchState, switching: Boolean, name: String, select: (String?) -> Unit) {
    if (!watch.follow) {
        TextButton(onClick = { select(null) }, enabled = !switching, modifier = Modifier.testTag("viewer.follow")) {
            Text("Follow $name")
        }
    }
    if (watch.tabs.isEmpty()) return
    if (watch.tabs.size == 1) {
        Caption(watch.tabs.first().label)
        return
    }
    Row(
        Modifier.horizontalScroll(rememberScrollState()).testTag("viewer.tabs"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        watch.tabs.forEachIndexed { index, tab ->
            key(tab.id) {
                FilterChip(
                    selected = watch.tab == tab.id,
                    enabled = !switching,
                    onClick = { if (watch.tab != tab.id) select(tab.id) },
                    label = { Text(tab.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    modifier = Modifier.heightIn(min = 48.dp).widthIn(max = 260.dp).testTag("viewer.tab.$index"),
                )
            }
        }
    }
}
