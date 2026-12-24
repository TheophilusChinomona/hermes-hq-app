package com.hqbot.android

import androidx.compose.runtime.staticCompositionLocalOf
import com.hqbot.android.library.LibraryFile
import com.hqbot.android.library.validBot
import com.hqbot.android.library.validSession

/** Where Back should land after reading a result or following a workspace source.
 * This is retained only for its navigation slot. Details fetch fresh content on return. */
internal sealed interface WorkspaceDetail {
    data class Delivery(val owner: String, val session: String) : WorkspaceDetail
    data class Run(val owner: String, val job: String, val session: String) : WorkspaceDetail
    data class File(val item: LibraryFile, val mentions: List<LibraryFile>, val canPin: Boolean) : WorkspaceDetail
    data class Tile(val source: String) : WorkspaceDetail
    data class Helpers(val filter: String, val index: Int, val offset: Int) : WorkspaceDetail
}

internal data class WorkspaceReturn(val route: String, val detail: WorkspaceDetail)
internal data class WorkChatOrigin(val parent: ThreadRef?, val profile: String, val location: WorkspaceReturn?)

internal class WorkspaceChats(
    val back: WorkspaceDetail?,
    val consumed: () -> Unit,
    val show: (String, String, String, WorkspaceDetail) -> Boolean,
)

internal val LocalWorkspaceChats = staticCompositionLocalOf<WorkspaceChats?> { null }

internal fun HqModel.workspaceChats(source: MobileGateway, route: String): WorkspaceChats {
    val generation = workEpoch
    val destination = returningWork?.takeIf { it.route == route }
    return WorkspaceChats(destination?.detail, {
        if (returningWork === destination) returningWork = null
    }) { profile, id, title, detail ->
        if (workEpoch != generation || source !== api || nav.page != route || !currentGateway(source) ||
            switching || credentialsForm || !inForeground || account?.key != source.accountId ||
            !validBot(profile) || !validSession(id) || id.startsWith("cron_output:") ||
            engine == Engine.OPENCLAW || bots.none { it.key == profile }) return@WorkspaceChats false
        val key = threadKey(profile, id)
        val known = threads.find { it.key == key } ?: chats[key]?.thread
        val result = detail is WorkspaceDetail.Delivery || detail is WorkspaceDetail.Run
        if (known?.archived == true || result && (known?.protected == true || readOnly || source.readOnly))
            return@WorkspaceChats false
        // Only authenticated, profile-scoped source rows can produce a target.
        // A paged-out source is resumed by exact stored ID. Hermes checks both IDs
        // and the profile before exposing content. Never fall back to the Bot chat.
        val target = known ?: if (source.demo) null else ThreadRef(profile, id, title.ifBlank { "Source chat" })
        if (target == null || target.profile != profile || target.sid != id) return@WorkspaceChats false
        openFromWork(target, WorkspaceReturn(route, detail))
        selected?.key == target.key && nav.page == "conversation"
    }
}
