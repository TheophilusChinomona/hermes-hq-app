package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.RemoveCircleOutline
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import kotlin.math.roundToInt

/** Keep the complete layout, including hidden and temporarily unavailable pins.
 * If another window has edited it in the interim, Undo must leave that work alone. */
internal data class MorePinEdit(
    val owner: String,
    val before: List<String>,
    val applied: List<String>,
    val label: String,
) {
    fun restore(account: String?, current: List<String>) = before.takeIf {
        owner == account && applied == current && applied != before
    }
}

@Stable
internal class MorePins(private val owner: String?) {
    var open by mutableStateOf("")
    var latest by mutableStateOf<MorePinEdit?>(null)
        private set
    val bar = SnackbarHostState()

    fun toggle(m: HqModel, page: Place, rendered: List<String>) {
        open = ""
        val current = m.pins.dropLast(1)
        if (owner == null || owner != m.account?.key || m.nav.page != "more" || m.switching ||
            rendered != current || !Directory.validPin(page.id) || m.pages.none { it.id == page.id && it.pinnable }) return
        val removing = page.id in current
        if (removing && current.size == 1) return
        if (!removing && current.size >= 4) { m.navigate("edit-tabs"); return }
        val before = m.savedPins
        m.setVisiblePins(if (removing) current - page.id else current + page.id)
        if (before != m.savedPins) latest = MorePinEdit(owner, before, m.savedPins,
            page.label + if (removing) " removed from the tab bar." else " pinned to the tab bar.")
    }

    suspend fun showUndo(m: HqModel) {
        val change = latest ?: return
        val result = bar.showSnackbar(change.label, actionLabel = "Undo", duration = SnackbarDuration.Long)
        if (latest === change && result == SnackbarResult.ActionPerformed && !m.switching && m.nav.page == "more") {
            val original = change.restore(m.account?.key, m.savedPins)
            if (original != null) m.set("pins", JSONArray(original))
            else m.notice = "The tab bar changed again. Your latest pins have been kept."
        }
        if (latest === change) latest = null
    }
}

@Composable
internal fun MorePinSwipe(
    state: MorePins, id: String, pinned: Boolean, enabled: Boolean, label: String,
    toggle: () -> Unit, content: @Composable BoxScope.() -> Unit,
) {
    if (!enabled) return Box(Modifier.fillMaxWidth(), content = content)
    val open = state.open == id
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val width = with(LocalDensity.current) { 88.dp.toPx() }
    val apply by rememberUpdatedState(toggle)
    var drag by remember(id, pinned, open) { mutableFloatStateOf(0f) }
    val distance = ((if (open) width else 0f) + drag).coerceIn(0f, width).roundToInt()
    BackHandler(open) { state.open = "" }
    Box(Modifier.fillMaxWidth().clipToBounds().pointerInput(id, pinned, open, rtl, width) {
        detectHorizontalDragGestures(onDragStart = {
            if (!open) state.open = ""
            drag = 0f
        }, onDragCancel = { drag = 0f }, onDragEnd = {
            val end = (if (open) width else 0f) + drag
            drag = 0f
            when {
                !open && end > size.width * .72f -> { state.open = ""; apply() }
                end > width * .42f -> state.open = id
                else -> state.open = ""
            }
        }) { change, dx ->
            change.consume()
            drag += if (rtl) dx else -dx
        }
    }) {
        Box(Modifier.offset { IntOffset(-distance, 0) }) {
            content()
            if (open) Box(Modifier.matchParentSize().clickable(onClickLabel = "Close tab options") { state.open = "" })
        }
        if (distance > 0) Box(Modifier.matchParentSize()) {
            Column(Modifier.align(Alignment.CenterEnd).width(88.dp).fillMaxHeight()
                .offset { IntOffset(width.roundToInt() - distance, 0) }
                .background(MaterialTheme.colorScheme.primary)
                .testTag("more.pin." + id)
                .clickable(role = Role.Button) { state.open = ""; apply() }
                .semantics { contentDescription = label },
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                val foreground = MaterialTheme.colorScheme.onPrimary
                Icon(if (pinned) Icons.Rounded.RemoveCircleOutline else Icons.Rounded.PushPin, null,
                    Modifier.size(20.dp), tint = foreground)
                Text(if (pinned) "Unpin" else "Pin", color = foreground, style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}
