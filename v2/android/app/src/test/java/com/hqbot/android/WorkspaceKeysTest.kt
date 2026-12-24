package com.hqbot.android

import android.view.KeyEvent as K
import org.junit.Assert.*
import org.junit.Test

class WorkspaceKeysTest {
    @Test fun everyShortcutIsUniqueAndHasAnEquivalentOnAppleKeyboards() {
        assertEquals(KeyIntent.entries.size, KeyIntent.entries.map { it.chord }.toSet().size)
        for (action in KeyIntent.entries) {
            for (ctrl in listOf(false, true)) {
                val key = workspaceKey(action.code, ctrl, !ctrl, action.alt, action.shift)
                assertEquals(WorkspaceKey(action), key)
            }
        }
    }
    @Test fun keyboardEditingAndTypingStayWithTheFocusedControl() {
        for (key in listOf(K.KEYCODE_A, K.KEYCODE_C, K.KEYCODE_V, K.KEYCODE_Z, K.KEYCODE_Y, K.KEYCODE_X)) {
            assertNull(workspaceKey(key, true, false, false, false))
        }
        for (shortcut in KeyIntent.entries) {
            assertNull(workspaceKey(shortcut.code, false, false, shortcut.alt, shortcut.shift))
            assertNull(workspaceKey(shortcut.code, true, true, shortcut.alt, shortcut.shift))
            if (shortcut.key.length == 1) {
                val key = KeyChord(shortcut.key.single().lowercaseChar(), ctrl = true,
                    alt = shortcut.alt, shift = shortcut.shift)
                assertNotNull(key.label, key.conflict)
            }
        }
    }
    @Test fun tabSlotsFollowTheCurrentOrderAndNeverShiftByOne() {
        for (n in 0..8) assertEquals(n, workspaceKey(K.KEYCODE_1 + n, true, false, false, false)?.tab)
        assertNull(workspaceKey(K.KEYCODE_1, true, false, false, true))
        assertNull(workspaceKey(K.KEYCODE_0, true, false, false, false))
    }
    @Test fun onlyTheUnshiftedCommandEnterRequestsSend() {
        for (code in listOf(K.KEYCODE_ENTER, K.KEYCODE_NUMPAD_ENTER)) {
            assertEquals(KeyIntent.SEND, workspaceKey(code, true, false, false, false)?.command)
            assertNull(workspaceKey(code, true, false, false, true))
            assertNull(workspaceKey(code, false, false, false, false))
            assertNull(workspaceKey(code, false, true, true, false))
        }
    }
}
