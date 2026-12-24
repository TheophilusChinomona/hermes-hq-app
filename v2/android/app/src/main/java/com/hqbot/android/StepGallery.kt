package com.hqbot.android

import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.hqbot.android.stepshots.StepImage
import com.hqbot.android.stepshots.StepImageParser
import com.hqbot.android.stepshots.StepScreenshots

internal fun ChatSnapshot.retireScreenshots() {
    screenshots?.clear()
    rows.forEach { it.screenshot?.revoke() }
}

/** Images from earlier pages each keep their original authorization. Do not reconstruct them from text. */
internal fun ChatSnapshot.stepPictures(): List<StepImage> {
    val images = rows.asReversed().mapNotNull { row ->
        row.screenshot?.takeIf { it.available && row.role == "tool" && !row.partial && !row.failed &&
            row.admission == it.admissionId.orEmpty() && row.label == it.toolName }
    }
    return images.distinctBy { it.callId to it.admissionId }.sortedByDescending { it.capturedAtMillis }
}

@Composable internal fun StepGallery(m: HqModel, api: HqApi, chat: ChatSnapshot, initial: StepImage? = null) {
    val active = chat.thread
    val examples = remember(api, active.key, chat.runtime) {
        if (api.demo) StepImageParser(api, active.sid, chat.runtime) else null
    }
    DisposableEffect(examples) { onDispose { examples?.clear() } }
    val items = examples?.steps ?: chat.stepPictures()
    if (initial != null && initial !in items) return
    var open by remember(api, active.key, chat.runtime, initial) { mutableStateOf(false) }
    val page = m.nav.page
    fun current(): Boolean {
        val live = m.chat ?: return false
        return m.inForeground && m.currentGateway(api) && m.api === api && api.profile == active.profile &&
            m.nav.page == page && m.selected?.key == active.key && live.thread.key == active.key &&
            live.runtime == chat.runtime && (api.demo || live.screenshots === chat.screenshots) &&
            (initial == null || initial in live.stepPictures())
    }
    if (m.api !== api || api.profile != active.profile || !m.currentGateway(api)) return
    TextButton({ if (current()) open = true }, Modifier.testTag(if (initial == null) "stepshots.latest" else "stepshots.result")) {
        Text(if (initial == null) "Latest screenshots" else "Screenshot")
    }
    if (open) StepScreenshots(api, active.sid, chat.runtime, items, initial, ::current) { open = false }
}
