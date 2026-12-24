package com.hqbot.android.clawtheme

import org.json.JSONArray
import org.json.JSONObject

/** A page-local Control UI for demo accounts. It has no connection or host submission callback. */
internal class ThemeSample(local: ThemeLocal) {
    private val skins = ClawSkin.entries.filter { it.localId in local.available }.ifEmpty { listOf(ClawSkin.Claw) }
    private var choice = ThemeChoice(
        skins.firstOrNull { it.localId != local.skin } ?: skins.first(),
        if (local.mode == "dark") ClawMode.Light else ClawMode.Dark,
    )

    fun change() {
        val next = skins[(skins.indexOf(choice.skin) + 1) % skins.size]
        choice = ThemeChoice(next, ClawMode.entries[(choice.mode.ordinal + 1) % ClawMode.entries.size])
    }

    private fun current() = JSONObject()
        .put("id", choice.skin.id).put("mode", choice.mode.id).put("scope", "profile")

    fun list(): JSONObject {
        val themes = JSONArray()
        for (skin in skins) themes.put(JSONObject().put("id", skin.id).put("source", "builtin"))
        return JSONObject().put("current", current()).put("themes", themes)
    }

    fun submit(request: ReviewedTheme): JSONObject {
        check(request.method == THEME_SET)
        val params = request.consume()
        check(params.length() == 2)
        val skin = skins.single { it.id == params.opt("id") }
        choice = ThemeChoice(skin, checkNotNull(ClawMode.parse(params.opt("mode"))))
        return JSONObject().put("current", current())
    }
}
