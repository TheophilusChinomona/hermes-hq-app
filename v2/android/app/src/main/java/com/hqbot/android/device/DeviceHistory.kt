package com.hqbot.android.device

import android.app.KeyguardManager
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.hqbot.android.Confirm
import com.hqbot.android.HqModel
import com.hqbot.android.muted
import java.text.DateFormat
import java.util.Date
import org.json.JSONArray
import org.json.JSONObject

internal const val DEVICE_HISTORY = "personalToolHistory"
internal const val DEVICE_HISTORY_ROUTE = "device-history"

internal enum class DeviceAction(val label: String) {
    ENABLED("Allowed on this device"), DISABLED("Turned off"), ONCE("Allowed once"), DECLINED("Declined"),
    DENIED("Permission denied"), PREVIEWED("Preview opened"), REVIEWED("Reviewed for a chat draft"),
    HANDOFF("Requested another app"), STOPPED("Session stopped"), CANCELED("Canceled"),
    EDITOR("Opened another app for review"), UNAVAILABLE("Unavailable"), LOCKED("Stopped while locked")
}

internal data class DeviceEntry(val feature: DeviceFeature, val action: DeviceAction, val minute: Long) {
    fun json() = JSONObject().put("tool", feature.key).put("result", action.name).put("minute", minute)
}

// Canonicalize every entry. Neither a tag supplied by an app nor any request arguments
// can enter the journal, even when a previous version left unrecognized keys behind.
internal fun deviceHistory(raw: JSONArray?, now: Long = System.currentTimeMillis()): List<DeviceEntry> {
    if (raw == null) return emptyList()
    return buildList {
        for (i in 0 until minOf(raw.length(), 50)) {
            val obj = raw.optJSONObject(i) ?: continue
            val feature = DeviceFeature.entries.firstOrNull { it.key == obj.optString("tool") } ?: continue
            val result = DeviceAction.entries.firstOrNull { it.name == obj.optString("result") } ?: continue
            val minute = (obj.opt("minute") as? Number)?.toLong() ?: continue
            if (minute !in 1..now / 60_000 + 1) continue
            add(DeviceEntry(feature, result, minute))
        }
    }
}

internal fun addDeviceEntry(raw: JSONArray?, tool: DeviceFeature, action: DeviceAction,
                            now: Long = System.currentTimeMillis()): JSONArray {
    val current = DeviceEntry(tool, action, now / 60_000)
    return JSONArray((listOf(current) + deviceHistory(raw, now).take(49)).map { it.json() })
}

internal class DeviceJournal(private val model: HqModel, private val owner: String) {
    fun record(tool: DeviceFeature, action: DeviceAction) {
        if (model.account?.key != owner || model.switching) return
        model.set(DEVICE_HISTORY, addDeviceEntry(model.prefs.optJSONArray(DEVICE_HISTORY), tool, action))
    }
}

internal val LocalDeviceJournal = staticCompositionLocalOf<DeviceJournal?> { null }

@Composable internal fun PersonalPrivacy(demo: Boolean, locked: () -> Unit) {
    if (demo) return
    val activity = LocalActivity.current ?: return
    val window = activity.window
    val onLock by rememberUpdatedState(locked)
    DisposableEffect(window) {
        val hadFlag = window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (!hadFlag) window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
    val guard = LocalContext.current.getSystemService(KeyguardManager::class.java)
    LifecycleResumeEffect(guard) {
        if (guard?.isDeviceLocked == true) onLock()
        onPauseOrDispose { if (guard?.isDeviceLocked == true) onLock() }
    }
}

@Composable internal fun DeviceHistoryPage(m: HqModel) {
    val owner = m.account?.key ?: return
    val rows = remember(m.prefs) { deviceHistory(m.prefs.optJSONArray(DEVICE_HISTORY)) }
    var review by remember(owner) { mutableStateOf(false) }
    val whenUsed = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
    LazyColumn(Modifier.fillMaxSize().testTag("device.history"), contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item {
            Text("The last 50 Personal tools events for this gateway stay on this device. " +
                "History includes the tool, result and time. It excludes names, messages and selected details.", color = muted)
            if (rows.isEmpty()) Text("No recent access", Modifier.padding(vertical = 24.dp),
                style = MaterialTheme.typography.titleMedium)
            else TextButton({ review = true }) { Text("Clear history", color = MaterialTheme.colorScheme.error) }
        }
        itemsIndexed(rows) { index, entry ->
            if (index > 0) HorizontalDivider(Modifier.padding(bottom = 12.dp))
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.Start) {
                Text(entry.feature.title, style = MaterialTheme.typography.titleMedium)
                Text(entry.action.label)
                Text(whenUsed.format(Date(entry.minute * 60_000L)), style = MaterialTheme.typography.bodySmall, color = muted)
            }
        }
    }
    if (review) Confirm("Clear recent access?",
        "Remove this gateway’s Personal tools history from this device. Permissions and drafts stay as they are.",
        "Clear", { review = false }, dangerous = true) {
        if (m.account?.key == owner && !m.switching) m.set(DEVICE_HISTORY, null)
    }
}
