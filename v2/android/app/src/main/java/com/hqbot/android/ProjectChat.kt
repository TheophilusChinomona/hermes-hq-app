package com.hqbot.android

import org.json.JSONObject

internal data class ChatLocation(val profile: String, val id: String, val name: String, val directory: String) {
    val key get() = directory.ifEmpty { "id:$profile/$id" }

    fun fields() = obj("project_id" to id, "cwd" to directory.ifBlank { null }, "cwd_explicit" to true.takeIf { directory.isNotEmpty() })

    fun verify(snapshot: JSONObject) {
        val info = snapshot.optJSONObject("info") ?: snapshot
        val owner = info.text("profile_name", "profile")
        val project = info.child("project").text("id").ifBlank { info.text("project_id") }
        val folder = directoryOf(info.text("cwd"))
        if (owner.isNotEmpty() && owner != profile || project.isNotEmpty() && project != id ||
            directory.isNotEmpty() && folder != directory || directory.isEmpty() && project != id)
            throw GatewayError("Hermes couldn’t confirm this project. The message wasn’t sent.")
    }
}

private fun directoryOf(path: String) = path.trim().let { if (it.isEmpty()) "" else it.trimEnd('/').ifEmpty { "/" } }

/** A project has a stable id. Never borrow a directory from another Bot or use the last chat's working copy. */
internal fun resolveChatLocation(owner: String, catalog: JSONObject, projectId: String, name: String = "",
                                 previousRoot: String? = null): ChatLocation {
    fun changed(): Nothing = throw GatewayError("The project changed. Reopen it and review the destination before sending.")
    if (projectId.length !in 1..512 || projectId.any { it.isISOControl() }) changed()
    val project = catalog.rows("projects").singleOrNull { it.text("id") == projectId && !it.optBoolean("archived") } ?: changed()
    if (project.text("profile", "profile_name").let { it.isNotBlank() && it != owner }) changed()
    val fresh = project.text("name")
    if (fresh.isBlank() || name.isNotBlank() && name != fresh && name != projectId) changed()
    val path = project.text("primary_path").ifEmpty {
        val primary = project.rows("folders").filter { it.optBoolean("is_primary") }
        if (primary.size > 1) changed()
        primary.singleOrNull()?.text("path").orEmpty()
    }
    if (path.any { it.isISOControl() }) changed()
    val directory = directoryOf(path)
    if (previousRoot != null && directory != directoryOf(previousRoot)) changed()
    return ChatLocation(owner, projectId, fresh, directory)
}

internal suspend fun HqApi.location(projectId: String, name: String = "", root: String? = null): ChatLocation =
    resolveChatLocation(profile, rpc("projects.list"), projectId, name, root)
