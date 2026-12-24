package com.hqbot.android.device

import com.hqbot.android.portablePreferences
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeviceHistoryTest {
    @Test fun theNewestFiftyEventsAreCoarsenedToMinutes() {
        var events = JSONArray()
        for (i in 1L..57L) events = addDeviceEntry(events, DeviceFeature.LOCATION, DeviceAction.ONCE, i * 60_000L + 501L)
        val rows = deviceHistory(events, 58L * 60_000)
        assertEquals((57L downTo 8L).toList(), rows.map { it.minute })
        assertTrue(rows.all { it.feature == DeviceFeature.LOCATION && it.action == DeviceAction.ONCE })
        assertFalse(DEVICE_HISTORY in portablePreferences)
    }

    @Test fun sensitiveValuesAndUnknownLabelsCannotBecomeHistory() {
        val item = DeviceEntry(DeviceFeature.CONTACTS, DeviceAction.PREVIEWED, 8)
        val raw = JSONArray().put(item.json().put("name", "Casey Example").put("phone", "555-0131"))
            .put(item.json().put("result", "Other details")).put(item.json().put("tool", "arbitrary"))
            .put(item.json().put("minute", 100)).put(JSONObject()).put("ignored")
        val next = addDeviceEntry(raw, DeviceFeature.MESSAGES, DeviceAction.DECLINED, 650000)
        assertEquals(2, next.length())
        assertEquals(item.json().toString().length, next.getJSONObject(1).toString().length)
        assertEquals(setOf("minute", "tool", "result"), next.getJSONObject(1).keys().asSequence().toSet())
        assertEquals(listOf(DeviceAction.DECLINED, DeviceAction.PREVIEWED), deviceHistory(next).map { it.action })
    }
}
