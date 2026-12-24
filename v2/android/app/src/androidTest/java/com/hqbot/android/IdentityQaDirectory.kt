package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Fictional, per-case server state. The registry and roster are separate reads, both
 * independent of the app's cache. Maple and Ivy deliberately share chat and schedule IDs. */
internal data class IdentityQaBot(
    val id: String,
    val title: String,
    val about: String,
    val model: String,
    val provider: String,
    val skills: Int = 0,
    val chat: String? = null,
    val revision: Int = 7,
    val prior: List<String> = emptyList(),
    val pinned: Boolean = false,
    val position: Int = 2,
    val busy: Boolean = false,
    val hidden: Boolean = false,
    val design: JSONObject? = null,
) {
    val path get() = "/gallery/profiles/$id"

    fun presentation() = obj(
        "title" to title, "description" to about, "pinned" to pinned, "hidden" to hidden,
        "pinOrder" to position, "custom" to true, "color" to "plum", "shape" to "round",
    )

    fun row(registry: Boolean, wrongChat: Boolean): JSONObject {
        val record = obj("name" to id, "path" to path, "model" to model, "provider" to provider,
            "description" to about, "display_name" to title, "is_default" to (id == "default"))
        if (registry) return record.put("skill_count", skills).put("gateway_running", busy)
        return record.apply {
            put("previous_names", JSONArray(prior))
            if (chat != null) put("canonical_session", obj("id" to if (wrongChat) "other-room" else chat))
            put("ui_meta", design ?: obj("hermes-bots" to presentation(), "dispatch-head" to obj("seed" to 12)))
            put("ui_meta_revisions", obj("hermes-bots" to revision, "dispatch-head" to if (design == null) 4 else revision))
        }
    }
}

internal data class IdentityQaDocument(val content: String, val revision: Int = 1, val managed: Boolean = false) {
    fun json() = obj("content" to content, "exists" to true, "revision" to "r$revision", "managed" to managed)
}

internal enum class IdentityQaView { LIVE, UNAVAILABLE, ROSTER_ONLY, READ_ONLY, DISAGREE }
internal enum class IdentityQaComparison { WRONG_BOT, WRONG_FOLDERS, CURRENT }

internal class IdentityQaDirectory {
    val bots = listOf(
        IdentityQaBot("default", "Maple", "Collects studio plans.", "maple-mini", "leaves", 2, "room"),
        IdentityQaBot("ivy", "Ivy", "Catalogues the prints.", "ink-pro", "paper", 3, "room",
            prior = listOf("leaf", "ivy-2"), pinned = true),
        IdentityQaBot("wren", "Wren", "Checks the frames.", "frame-lite", "birch", 1, "nest"),
        IdentityQaBot("juno", "Juno", "Arranges the wall.", "grid", "stone", busy = true),
        IdentityQaBot("herald", "Herald", "Files the handouts.", "ink-pro", "paper", hidden = true),
    ).associateByTo(linkedMapOf()) { it.id }
    val documents = mutableMapOf(
        "default" to IdentityQaDocument("List the studio exhibits."),
        "ivy" to IdentityQaDocument("Group prints by color."),
        "wren" to IdentityQaDocument("Check each frame.", managed = true),
    )
    var view = IdentityQaView.LIVE
    var comparison = IdentityQaComparison.CURRENT
    var unfinished: String? = null
    var delayedCreation: String? = null
    var mismatchedChat: String? = null
    val printOwner get() = bots.values.single { it.id != "default" && it.chat == "room" }.id

    fun directory(registry: Boolean): JSONObject {
        val rows = bots.values.filterNot { it.id == delayedCreation }.map {
            it.row(registry, wrongChat = it.id == mismatchedChat)
        }
        return obj("profiles" to JSONArray(rows),
            "install_id" to if (registry && view == IdentityQaView.DISAGREE) "another-install" else "gallery",
            "read_only" to (registry && view == IdentityQaView.READ_ONLY),
            "unfinished_deletes" to if (registry) JSONArray().apply {
                unfinished?.let { put(obj("name" to it)) }
            } else null)
    }

    fun sidebar() = obj("recents" to obj("sessions" to JSONArray(bots.values.mapNotNull { bot ->
        bot.chat?.let { chat ->
            val title = when (bot.id) {
                "default" -> "Gallery plans"
                "wren" -> "Frame notes"
                else -> "Print inventory"
            }
            obj("id" to chat, "profile" to bot.id, "title" to title, "pinned" to bot.pinned)
        }
    })))

    fun jobs(scope: String): JSONObject {
        val rows = listOf("default", printOwner).filter { scope == "all" || scope == it }.map { owner ->
            val prints = owner != "default"
            obj("id" to "outline", "profile" to owner, "enabled" to false, "state" to "paused",
                "name" to if (prints) "Print checklist" else "Frame checklist",
                "prompt" to if (prints) "Count the numbered prints." else "Count the spare frames.",
                "schedule" to "0 8 * * *", "deliver" to "local")
        }
        return obj("profile" to scope, "jobs" to JSONArray(rows))
    }

    fun describe(owner: String): JSONObject {
        val bot = bots.getValue(owner)
        val ivy = owner == "ivy"
        if (ivy && comparison == IdentityQaComparison.WRONG_BOT) return obj("name" to "default")
        fun names(vararg values: String) = JSONArray(values.map { obj("name" to it, "enabled" to true) })
            .put(obj("name" to "Disabled stencil", "enabled" to false))
        return obj("name" to owner,
            "model" to obj("default" to bot.model, "provider" to bot.provider),
            "skills" to if (ivy) names("Printing", "Inking", "Printing") else names("Planning"),
            "toolsets" to if (ivy) names("Images") else names("Calendar"),
            "mcp_servers" to if (ivy) names("Ink archive") else names(),
            "private_notes" to "Unlisted studio detail")
    }

    fun projects(owner: String): JSONObject {
        val ivy = owner == "ivy"
        val mismatch = ivy && comparison == IdentityQaComparison.WRONG_FOLDERS
        val folder = if (mismatch) "/Wrong/Owner" else if (ivy) "/Studio/Prints" else "/Studio/Plans"
        val folders = JSONArray().put(obj("path" to folder))
        if (ivy) folders.put(obj("path" to "/Studio/Ink"))
        return obj("profile" to if (mismatch) "default" else owner, "projects" to JSONArray()
            .put(obj("id" to "studio", "name" to "Studio", "primary_path" to folder, "folders" to folders))
            .put(obj("id" to "archive", "archived" to true, "primary_path" to "/Archived/Unused")))
    }
}

/** A single expectation is installed immediately before the final UI action. The body
 * is an independent wire contract, including omitted fields. Only a match changes state. */
internal class IdentityQaChange(
    val operation: String,
    val body: JSONObject?,
    val readback: Boolean = true,
    val status: Int = 200,
    val respond: IdentityQaDirectory.() -> JSONObject,
)

internal const val IDENTITY_QA_STARTER =
    "Separate facts from assumptions. Identify the most consequential risks first and suggest a way to check each one."

internal fun identityQaCreate(copy: Boolean): IdentityQaChange {
    val handle = if (copy) "ivy-3" else "rowan"
    val about = if (copy) "" else "Review the exhibition notes."
    val body = obj("name" to handle, "description" to about, "no_alias" to true, "no_skills" to true,
        "share_auth" to false, "mirror_credentials" to false, "clone_config" to false, "clone_all" to false,
        "clone_channels" to false, "sync_imports" to false)
    if (copy) body.put("model", "ink-pro").put("provider", "paper") else body.put("soul", IDENTITY_QA_STARTER)
    return IdentityQaChange("profiles.create", body) {
        check(handle !in bots)
        val bot = if (copy) IdentityQaBot(handle, "Ivy 3", about, "ink-pro", "paper")
            else IdentityQaBot(handle, "Rowan", about, "studio-mini", "studio")
        bots[handle] = bot
        documents[handle] = IdentityQaDocument(if (copy) "" else IDENTITY_QA_STARTER)
        if (copy) delayedCreation = handle
        // The second documented creation receipt omits ok, but includes path and sharing.
        obj("ok" to true.takeUnless { copy }, "name" to handle, "path" to bot.path,
            "mirrored" to obj("auth" to false, "env" to false, "voice" to false),
            "model_set" to copy, "soul_written" to !copy)
    }
}

internal fun identityQaTransfer(acceptCost: Boolean) = IdentityQaChange("profiles.configure",
    obj("name" to "wren", "model" to "ink-pro", "provider" to "paper",
        "confirm_expensive_model" to acceptCost), readback = acceptCost) {
    val before = bots.getValue("wren")
    check(before.model == "frame-lite" && before.provider == "birch")
    if (!acceptCost) {
        obj("ok" to false, "name" to "wren", "confirm_required" to true,
            "confirm_message" to "Ink Pro has a higher rate.", "applied" to obj("model" to false))
    } else {
        bots["wren"] = before.copy(model = "ink-pro", provider = "paper")
        obj("ok" to true, "name" to "wren", "applied" to obj("model" to true))
    }
}

internal fun identityQaEdit(revision: Int, conflict: Boolean): IdentityQaChange {
    val meta = obj("title" to "Ivy Prints",
        "description" to if (conflict) "Catalogues the prints." else "The other editor kept the margins.",
        "pinned" to true, "hidden" to false, "pinOrder" to if (conflict) 2 else 5,
        "custom" to true, "color" to "plum", "shape" to "round")
    return IdentityQaChange("profiles.configure", obj("name" to "ivy", "ui_meta" to obj("hermes-bots" to meta),
        "ui_meta_expected_revisions" to obj("hermes-bots" to revision)), readback = !conflict) {
        val before = bots.getValue("ivy")
        check(before.revision == revision)
        if (conflict) {
            bots["ivy"] = before.copy(about = "The other editor kept the margins.", position = 5, revision = revision + 1)
            obj("ok" to false, "name" to "ivy", "applied" to obj("ui_meta" to false,
                "ui_meta_conflicts" to obj("hermes-bots" to (revision + 1))))
        } else {
            bots["ivy"] = before.copy(title = "Ivy Prints", revision = revision + 1)
            obj("ok" to true, "name" to "ivy", "applied" to obj("ui_meta" to true,
                "ui_meta_revisions" to obj("hermes-bots" to (revision + 1))))
        }
    }
}

internal fun identityQaRename() = IdentityQaChange("PATCH ivy", obj("new_name" to "fern")) {
    val prior = checkNotNull(bots.remove("ivy"))
    val renamed = prior.copy(id = "fern", prior = prior.prior + "ivy")
    bots["fern"] = renamed
    documents["fern"] = checkNotNull(documents.remove("ivy"))
    mismatchedChat = "fern"
    obj("ok" to true, "name" to "fern", "path" to renamed.path)
}

internal fun identityQaDelete() = IdentityQaChange("DELETE wren", null) {
    val removed = checkNotNull(bots.remove("wren"))
    documents.remove("wren")
    unfinished = "wren"
    obj("ok" to true, "name" to "wren", "path" to removed.path)
}
