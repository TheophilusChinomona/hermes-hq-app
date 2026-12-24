package com.hqbot.android

import com.hqbot.android.quick.QuickScope
import com.hqbot.android.quick.QuickTile
import com.hqbot.android.quick.readBoard
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FavoriteLauncherTest {
    private val scope = QuickScope("museum", "ivy", listOf("ivy", "wren"))
    private val salt = "00001111-0000-4444-aaaa-887766554433"
    private val action = obj("id" to "opening", "bot" to "ivy", "name" to "Museum",
        "kind" to "chat-session", "sessionId" to "floorplans")
    private val token = checkNotNull(FavoriteLauncher.link(scope.account, salt, QuickTile(action)))
    private fun prefs(vararg items: JSONObject) = obj(WORK_SALT to salt,
        "quickBoard" to obj("seeded" to true, "tiles" to JSONArray(items.toList())))
    private fun resolve(data: JSONObject, active: QuickScope = scope, handle: String = token) =
        FavoriteLauncher.resolve(handle, data, active, readBoard(data.quickState(), active))

    @Test fun opaqueReferenceSurvivesLayoutAndNameEdits() {
        assertTrue(FavoriteLauncher.valid(token))
        assertFalse(FavoriteLauncher.valid("hq-local://favorite/$token"))
        val edited = action.copyObject().put("name", "Garden map").put("pageId", "second").put("wide", true)
        val found = checkNotNull(resolve(prefs(edited)))
        assertEquals("Garden map", found.title)
        assertEquals("floorplans", found["sessionId"])
    }

    @Test fun differentAccountOrNewLocalInstallationRequiresRepinning() {
        assertNull(resolve(prefs(action), scope.copy(account = "library")))
        assertNull(resolve(prefs(action).put(WORK_SALT, salt.reversed())))
        assertNull(resolve(prefs(action).put(WORK_SALT, "")))
        assertNull(resolve(prefs(action), handle = token + "0"))
    }

    @Test fun hiddenOrAmbiguousOwnersAndUnavailableRoutesCannotOpen() {
        assertNull(resolve(prefs(action), scope.copy(profiles = listOf("wren"))))
        assertNull(resolve(prefs(action), scope.copy(profiles = listOf("ivy", "ivy"))))
        assertNull(resolve(prefs(action), scope.copy(routes = setOf("tasks"))))
        assertNull(resolve(prefs(action.copyObject().put("gatewayId", "other"))))
    }

    @Test fun neverChooseFirstDuplicateOrMatchByTitle() {
        val different = action.copyObject().put("sessionId", "gallery")
        assertNull(resolve(prefs(action, different)))
        assertNull(resolve(prefs(different)))
        assertNull(resolve(prefs(action.copyObject().put("bot", "wren"))))
        assertNull(resolve(prefs(action.copyObject().put("id", "changed"))))
        assertNull(resolve(prefs()))
        assertNull(resolve(prefs(action.copyObject().put("private", true))))
        assertNull(resolve(prefs(action.copyObject().put("kind", "future-action"))))
    }

    @Test fun syntheticStarterTilesMustBeSavedBeforeTheyCanLaunch() {
        val data = obj(WORK_SALT to salt)
        val board = readBoard(data.quickState(), scope)
        val item = board.tiles.first { FavoriteLauncher.link(scope.account, salt, it) != null }
        val handle = checkNotNull(FavoriteLauncher.link(scope.account, salt, item))
        assertNull(resolve(data, handle = handle))
        assertEquals(item.id, resolve(prefs(item.data), handle = handle)?.id)
    }
}
