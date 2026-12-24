package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

/** Exercise a real profiles.create followed by the two-namespace appearance save.
 * The server expects an empty destination with independently guarded revisions. */
internal fun IdentityQaFlows.duplicateWithAppearance() {
    tap(hasTestTag("chat.title"))
    page("bot-info")
    tap(hasTestTag("bot.tab.SETTINGS"))
    form("Duplicate Bot") { wire.directory() }
    page("profile-manager")
    val id = "default-2"
    await(field("New Bot handle") and hasText(id)).assertExists()
    form("Review changes")
    fact("Display name", "Maple (copy)")
    disabled("Duplicate Bot")
    fill("Bot name and handle", "Maple @default")
    wire.assertWrites()
    val about = "Collects studio plans."
    val create = IdentityQaChange("profiles.create", obj("name" to id, "description" to about, "no_alias" to true,
        "no_skills" to false, "share_auth" to false, "mirror_credentials" to false, "clone_config" to true,
        "clone_all" to false, "clone_channels" to false, "sync_imports" to false, "clone_from" to "default")) {
        val bot = IdentityQaBot(id, "Default 2", about, "maple-mini", "leaves", 2,
            revision = 0, design = JSONObject())
        check(bots.put(id, bot) == null)
        val access = obj("auth" to "shared", "env" to false, "voice" to false)
        obj("ok" to true, "name" to id, "path" to bot.path, "mirrored" to access,
            "receipt" to obj("source_label" to "default", "path" to bot.path,
                "shared_channels" to JSONArray(), "mirrored" to access))
    }
    val meta = obj("hermes-bots" to obj("title" to "Maple (copy)", "imageKind" to "shape"),
        "dispatch-head" to obj("v" to 6, "theme" to "hq", "form" to "cloud", "color" to "lilac",
            "seed" to 12, "accentDot" to true, "eyes" to true, "tile" to "none", "look" to "slits",
            "mouth" to "none", "specs" to "none", "hat" to "none", "blush" to false))
    val design = IdentityQaChange("profiles.configure", obj("name" to id, "ui_meta" to meta,
        "ui_meta_expected_revisions" to obj("hermes-bots" to 0, "dispatch-head" to 0))) {
        val target = bots.getValue(id)
        check(target.revision == 0 && target.design?.length() == 0)
        bots[id] = target.copy(title = "Maple (copy)", revision = 1, design = meta)
        obj("name" to id, "ok" to true, "applied" to obj("ui_meta" to true))
    }
    form("Duplicate Bot") { wire.duplicate(create, design) }
    see("Created @default-2. Check provider access in Bot Info before chatting.")
    until("created Bot with a verified name and face") { state {
        !refreshing && bots.singleOrNull { it.key == id }?.name == "Maple (copy)"
    } }
    state {
        val extra = bots.single { it.key == id }
        assertEquals(bots.single { it.key == "default" }.portrait(), extra.portrait())
        assertFalse(extra.pinned || extra.hidden || extra.hasAvatar)
        assertTrue(extra.primaryChat.isEmpty() && threads.none { it.profile == id })
    }
    wire.assertWrites("profiles.create", "profiles.configure")
    Espresso.pressBack()
    await(hasTestTag("bot.tab.SETTINGS") and isSelected())
    icon("Back")
    chat()
}
