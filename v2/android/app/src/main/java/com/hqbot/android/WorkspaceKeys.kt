package com.hqbot.android

import android.view.KeyEvent as K
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import androidx.compose.runtime.*

internal enum class KeyIntent(val label: String, val code: Int, val key: String, val shift: Boolean = false, val alt: Boolean = false) {
    QUICK("Open Quickly", K.KEYCODE_K, "K"),
    SESSIONS("Search conversations", K.KEYCODE_F, "F", shift = true),
    SETTINGS("Settings", K.KEYCODE_COMMA, ","),
    BACK("Back", K.KEYCODE_LEFT_BRACKET, "["),
    REFRESH("Refresh the workspace", K.KEYCODE_R, "R"),
    NEW("New chat", K.KEYCODE_N, "N"),
    WITH("New chat with a Bot", K.KEYCODE_N, "N", shift = true),
    HERE("New chat in this project", K.KEYCODE_N, "N", alt = true),
    CLOSE("Close chat", K.KEYCODE_W, "W"),
    FIND("Find in chat", K.KEYCODE_F, "F"),
    NEXT("Next match", K.KEYCODE_G, "G"),
    PREVIOUS("Previous match", K.KEYCODE_G, "G", shift = true),
    MESSAGE("Go to message field", K.KEYCODE_L, "L"),
    SEND("Send or queue from the message field", K.KEYCODE_ENTER, "Enter"),
    HELP("Keyboard shortcuts", K.KEYCODE_SLASH, "/");

    val chord get() = listOfNotNull("Ctrl", "Alt".takeIf { alt }, "Shift".takeIf { shift }, key).joinToString(" + ")
    val modifiers get() = K.META_CTRL_ON or (if (shift) K.META_SHIFT_ON else 0) or (if (alt) K.META_ALT_ON else 0)
}

internal data class WorkspaceKey(val command: KeyIntent? = null, val tab: Int? = null)

internal fun workspaceKey(code: Int, ctrl: Boolean, meta: Boolean, alt: Boolean, shift: Boolean): WorkspaceKey? {
    if (ctrl == meta) return null
    if (code in K.KEYCODE_1..K.KEYCODE_9 && !alt && !shift) return WorkspaceKey(tab = code - K.KEYCODE_1)
    val target = if (code == K.KEYCODE_NUMPAD_ENTER) K.KEYCODE_ENTER else code
    val command = KeyIntent.entries.singleOrNull { it.code == target && it.shift == shift && it.alt == alt } ?: return null
    return WorkspaceKey(command)
}

internal fun K.workspaceKey() = workspaceKey(keyCode, isCtrlPressed, isMetaPressed, isAltPressed, isShiftPressed)

internal class WorkspaceKeyboard {
    var help by mutableStateOf(false)
    var newWith by mutableStateOf(false)
    var focus by mutableStateOf<FocusRequest?>(null)
    class FocusRequest(val target: KeyIntent)
    fun reset() { focus = null; help = false; newWith = false }
}

internal fun HqModel.keyShortcuts(): KeyboardShortcutGroup {
    val items = KeyIntent.entries.map { KeyboardShortcutInfo(it.label, it.code, it.modifiers) } +
        pins.take(9).mapIndexed { index, id ->
            KeyboardShortcutInfo(placeFor(id)?.label ?: "Tab " + (index + 1), K.KEYCODE_1 + index, K.META_CTRL_ON)
        }
    return KeyboardShortcutGroup("HQ Bot", items)
}

// Printable keys, editing commands and every send stay with the focused control.
// No launcher command ever confirms a request or sends a message.
internal fun HqModel.globalKeyboard(event: K, back: () -> Unit): Boolean {
    if (event.action != K.ACTION_DOWN || !inForeground || account == null || credentialsForm || switching ||
        changing || keyboard.help || keyboard.newWith || pendingPicker != null || activeMemo != null ||
        nav.page !in setOf("bots", "sessions", "conversation", "more", "settings", "chat", "appearance")) return false
    val shortcut = event.workspaceKey() ?: return false
    val command = shortcut.command
    if (command in setOf(KeyIntent.SEND, KeyIntent.FIND, KeyIntent.PREVIOUS, KeyIntent.NEXT)) return false
    if (event.repeatCount != 0) return true
    if (shortcut.tab != null) {
        val destination = pins.getOrNull(shortcut.tab) ?: return false
        selectTab(destination)
        return true
    }
    when (command) {
        KeyIntent.QUICK -> navigate("more")
        KeyIntent.SESSIONS -> navigate("sessions")
        KeyIntent.SETTINGS -> navigate("settings")
        KeyIntent.HELP -> keyboard.help = true
        KeyIntent.NEW -> bot?.let { newChat(it) } ?: return false
        KeyIntent.WITH -> if (bots.isNotEmpty()) keyboard.newWith = true else return false
        KeyIntent.HERE -> {
            val current = selected?.takeIf { nav.page == "conversation" && !it.archived } ?: return false
            val owner = bot?.takeIf { it.key == current.profile } ?: return false
            newChat(owner, current.project, current.cwd, current.projectId)
        }
        KeyIntent.CLOSE -> if (nav.page == "conversation") back() else return false
        KeyIntent.BACK -> if (nav.stack.isNotEmpty() || nav.previous != null) back() else return false
        KeyIntent.REFRESH -> if (nav.page in setOf("bots", "sessions", "more", "conversation") && !refreshing) refresh()
        KeyIntent.MESSAGE -> if (nav.page != "conversation") return false
        else -> return false
    }
    val target = when (command) {
        KeyIntent.QUICK -> KeyIntent.QUICK.takeIf { nav.page == "more" }
        KeyIntent.SESSIONS -> KeyIntent.SESSIONS.takeIf { nav.page == "sessions" }
        KeyIntent.NEW, KeyIntent.HERE, KeyIntent.MESSAGE -> KeyIntent.MESSAGE.takeIf { nav.page == "conversation" }
        else -> null
    }
    keyboard.focus = target?.let { WorkspaceKeyboard.FocusRequest(it) }
    return true
}
