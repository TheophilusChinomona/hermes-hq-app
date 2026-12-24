package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.nestedscroll.*
import androidx.compose.ui.platform.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.hqbot.android.dictation.DictationPreferences
import com.hqbot.android.dictation.DictationSheet

/** A deliberate pull at the top opens search. Never consume motion needed by the list or a child. */
@Composable
internal fun Modifier.pullToSearch(enabled: Boolean, open: () -> Unit): Modifier {
    if (!enabled) return this
    val threshold = with(LocalDensity.current) { 56.dp.toPx() }
    val trigger by rememberUpdatedState(open)
    return nestedScroll(remember(threshold) {
        object : NestedScrollConnection {
            private var pulled = 0f
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || consumed.y != 0f || available.y < 0f) pulled = 0f
                if (source == NestedScrollSource.UserInput && available.y > 0f) {
                    pulled += available.y
                    if (pulled >= threshold) {
                        pulled = 0f
                        trigger()
                    }
                }
                return Offset.Zero
            }
            override suspend fun onPreFling(available: Velocity): Velocity {
                pulled = 0f
                return Velocity.Zero
            }
        }
    })
}

@Composable
internal fun PageSearchBar(
    m: HqModel, hint: String, value: String, onValue: (String) -> Unit,
    requested: Boolean, onCancel: () -> Unit,
    shortcut: KeyIntent? = null, onSubmit: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null, tag: String = "search-" + hint, placeholder: String = hint,
    focusRequester: FocusRequester? = null, inset: androidx.compose.ui.unit.Dp? = null,
) {
    val owner = remember { m.account?.key }
    val focus = focusRequester ?: remember { FocusRequester() }
    val manager = LocalFocusManager.current
    val softKeys = LocalSoftwareKeyboardController.current
    val pending = m.keyboard.focus
    // Restoring an expanded search should restore its results without reopening the IME.
    // A new button press or hardware shortcut still focuses the field immediately.
    var focusedOnce by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(requested, pending) {
        if (!requested) focusedOnce = false
        else if (!focusedOnce || pending != null && pending.target == shortcut) {
            withFrameNanos { }
            if (owner == m.account?.key) {
                if (pending != null && pending.target == shortcut && pending === m.keyboard.focus) m.keyboard.focus = null
                focus.requestFocus()
                focusedOnce = true
                softKeys?.show()
            }
        }
    }
    fun close() {
        manager.clearFocus()
        onCancel()
    }
    fun finish() {
        manager.clearFocus()
        if (value.isNotBlank()) onSubmit?.invoke()
    }
    BackHandler(requested || value.isNotEmpty()) {
        // Ctrl+Shift+F pushes Sessions over this very conversation. An empty
        // search has nothing to clear, so one Back returns to its original draft.
        val returnToChat = requested && value.isEmpty() && shortcut == KeyIntent.SESSIONS &&
            m.nav.page == "sessions" && m.nav.stack.dropLast(1).lastOrNull() == "conversation"
        close()
        if (returnToChat) m.back()
    }
    val strong = m.prefs.optBoolean("contrast")
    val slim = LocalConfiguration.current.screenWidthDp < 360 || LocalDensity.current.fontScale > 1.35f
    Row(Modifier.fillMaxWidth().padding(horizontal = inset ?: if (slim) 12.dp else 20.dp, vertical = 7.dp)
        .controlPlate(strong).heightIn(min = 50.dp).padding(horizontal = 3.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (leading != null) leading() else {
            Box(Modifier.size(if (slim) 38.dp else 46.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(38.dp).controlPlate(strong), contentAlignment = Alignment.Center) {
                    HqIcon("search", 20.dp)
                }
            }
            Spacer(Modifier.width(6.dp))
        }
        val prompt = if (slim && placeholder.length > 15) "Search" else placeholder
        BasicTextField(value, onValue, modifier = Modifier.weight(1f).testTag(tag)
            .focusRequester(focus).padding(vertical = 12.dp).semantics { contentDescription = hint },
            singleLine = true, textStyle = MaterialTheme.typography.bodyLarge.copy(color = ink),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { finish() }),
            cursorBrush = SolidColor(accent), decorationBox = { field ->
                if (value.isEmpty()) Text(prompt, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                field()
            })
        if (value.isNotEmpty()) ActionIcon("Clear search", Icons.Rounded.Close) { onValue("") }
        else Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
            Box(Modifier.size(38.dp).controlPlate(strong))
            FieldDictation("Dictate search", m, value, onValue)
        }
        if (requested) ActionIcon("Cancel search", Icons.Rounded.Cancel) { close() }
        else if (onSubmit != null && (!slim || value.isNotBlank())) {
            val ready = value.isNotBlank()
            IconButton(onClick = ::finish, enabled = ready) {
                Box(Modifier.size(38.dp).background(if (ready) accent else ink.copy(alpha = .16f), CircleShape),
                    contentAlignment = Alignment.Center) {
                    val color = if (ready) MaterialTheme.colorScheme.onPrimary else muted
                    if (leading == null) Icon(Icons.Rounded.ArrowForward, "Open first result", tint = color)
                    else Icon(Icons.Rounded.Forum, "Open first result", tint = color)
                }
            }
        }
    }
}

@Composable
internal fun FieldDictation(label: String, model: HqModel, value: String, update: (String) -> Unit) {
    val demo = model.engine == Engine.DEMO
    val owner = remember(model.account?.key) { model.account?.key }
    val manager = LocalFocusManager.current
    var speak by remember(owner) { mutableStateOf(false) }
    ActionIcon(label, Icons.Rounded.Mic) { manager.clearFocus(); speak = true }
    if (!speak) return
    DictationSheet(null, demo, DictationPreferences(model.prefs.optBoolean("liveWords", demo)).encode(),
        onPreference = { if (model.account?.key == owner) model.set("liveWords", DictationPreferences.read(it).liveWords) },
        onInsert = { words ->
            if (model.account?.key != owner || !model.inForeground || model.switching) false
            else { update((value.trimEnd() + " " + words.trim()).trim()); true }
        },
        onClose = { speak = false })
}
