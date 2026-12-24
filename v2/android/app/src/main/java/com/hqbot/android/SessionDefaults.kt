package com.hqbot.android

import org.json.JSONObject

internal const val SESSION_SETTINGS = "session-settings"
internal const val FOLDER_DEFAULTS = "defaultProjectFolders"
internal const val ARCHIVE_SETTINGS = "sampleSessionSettings"
internal const val DAY_MILLIS = 86_400_000L

/** This is a gateway policy. Only the fictional workspace applies it locally. */
internal data class ArchivePolicy(val enabled: Boolean, val days: Int) {
    init { require(days >= 1) }

    fun json() = obj("auto_archive" to enabled, "auto_archive_days" to days)

    fun eligible(thread: ThreadRef, now: Long): Boolean =
        enabled && !thread.pinned && !thread.hidden && !thread.archived && !thread.protected &&
            !thread.fresh && thread.updated > 0 && now - thread.updated >= days * DAY_MILLIS

    companion object {
        fun parse(config: JSONObject): ArchivePolicy {
            if (config.optBoolean("read_only") || config.opt("ok") == false || config.text("error").isNotBlank())
                throw GatewayError("Session settings aren’t available for this Bot.")
            val data = config.optJSONObject("config") ?: config
            val section = data.optJSONObject("sessions") ?: if (data.isNull("sessions")) JSONObject() else throw statusError(409)
            val enabled = section.opt("auto_archive") as? Boolean
                ?: if (section.isNull("auto_archive")) false else throw statusError(409)
            val value = (section.opt("auto_archive_days") ?: 30) as? Number ?: throw statusError(409)
            val days = value.toInt()
            if (days < 1 || days.toDouble() != value.toDouble()) throw statusError(409)
            return ArchivePolicy(enabled, days)
        }
    }
}

internal suspend fun HqApi.autoArchive(): ArchivePolicy =
    ArchivePolicy.parse(request("/api/config", profile = profile))

internal suspend fun HqApi.changeArchivePolicy(before: ArchivePolicy, after: ArchivePolicy, current: () -> Boolean) {
    if (before == after) return
    if (!current() || autoArchive() != before || !current()) throw statusError(409)
    val patch = obj("config" to obj("sessions" to after.json()))
    val result = request("/api/config", "PUT", patch, profile)
    if (result.opt("ok") != true || !current() || autoArchive() != after) {
        throw GatewayError("Couldn’t confirm the archive settings. Refresh before trying again.")
    }
}

internal fun folderPath(raw: String): String {
    val value = raw.trim()
    if (raw.length > 4096 || raw.any { it.isISOControl() } || value.contains("://"))
        throw GatewayError("Enter a folder path on the gateway computer.")
    return value
}

internal suspend fun HqApi.projectFolderExists(path: String): Boolean {
    val value = folderPath(path)
    if (value.isBlank()) return false
    if (demo) return value in listOf("/studio", "/studio/notes", "/studio/gallery")
    val data = try { request("/api/fs/list?path=" + encode(value), profile = profile) }
    catch (e: GatewayError) { if (e.code in setOf(404, 410)) return false else throw e }
    return data.text("error").isEmpty() && data.opt("ok") != false && data.optJSONArray("entries") != null
}

/** Resolve at the moment the chat is created. A change to the preference must not make the
 * original composer draft unreachable or override a folder explicitly chosen by the user. */
internal fun ThreadRef.defaultFolder(preferences: JSONObject) =
    preferences.child(FOLDER_DEFAULTS).text(profile).takeIf {
        fresh && !hidden && projectId.isEmpty() && project.isBlank() && cwd.isBlank() && origin == null && it.isNotBlank()
    }

internal suspend fun HqModel.openNewChat(transport: MobileGateway, original: ThreadRef, draft: Draft): ChatSnapshot {
    val folder = original.defaultFolder(prefs)
    suspend fun create(ref: ThreadRef): ChatSnapshot {
        if (transport !is HermesGateway) return transport.open(ref, draft)
        val choice = ModelChoice.parse(prefs.child("chatModels").child(original.key))
        return transport.openWithModel(ref, draft, choice)
    }
    if (folder == null || transport is ClawGateway) return create(original)
    val exists = transport.projectFolderExists(folder)
    if (!currentGateway(transport) || original.defaultFolder(prefs) != folder) throw statusError(409)
    // Only a read may fall back. A timed-out session.create is never repeated in another folder.
    if (!exists) notice = "The saved folder is unavailable. Using this Bot’s usual folder."
    return create(if (exists) original.copy(cwd = folder) else original)
}
