package com.hqbot.android

import org.json.JSONObject

/** A Bot's design is independent of its name, avatar and local account. Fields are
 * typed and bounded here before either rendering or writing them back to the gateway. */
internal data class FaceStyle(
    val theme: String = "hq",
    val tile: String = "none",
    val pattern: String = "face",
    val glyph: String = "✨",
    val eyes: Boolean = true,
    val robot: String = "blob",
    val expression: String = "pill",
    val visor: String = "band",
    val shell: String = "ink",
    val antenna: String = "none",
    val ears: String = "none",
    val mouth: String = "none",
    val blush: Boolean = false,
) {
    val shapes get() = theme == "shape"
    val hq get() = theme == "hq"
    val matrix get() = theme == "matrix"
    fun formOptions() = when (theme) {
        "shape" -> shapeForms
        "matrix" -> FaceOptions.outlines
        "hq" -> hqForms
        else -> emptyList()
    }
    fun formFor(form: String): String {
        if (hq) return form.takeIf { it in hqForms } ?: "cloud"
        if (matrix) return when (form) {
            "pill" -> "tall"
            "blob" -> "pebble"
            "triangle" -> "drop"
            "star" -> "octagon"
            else -> form.takeIf { it in FaceOptions.outlines } ?: "round"
        }
        return when (form) {
            "flower", "clover" -> "cloud"
            "house", "ghost", "shield" -> "square"
            "sparkle", "sun", "crown" -> "star"
            "tall", "wide" -> "pill"
            "pebble", "mushroom" -> "blob"
            "leaf", "flame" -> "drop"
            "octagon" -> "hex"
            else -> form.takeIf { it in shapeForms } ?: "round"
        }
    }
    fun tones() = when (theme) {
        "hq" -> hqTones
        "shape", "matrix" -> shapeTones
        else -> FaceOptions.themeColors
    }.filterNot { it in retiredTones }

    fun tintFor(name: String): String {
        val color = retiredTones[name] ?: name
        if (hq) return color.takeIf { it in hqTones } ?: "lilac"
        return color.takeIf { it in FaceOptions.colors } ?: "mint"
    }

    fun record(): JSONObject = obj("v" to 6, "theme" to theme, "tile" to tile).also { fields ->
        when (theme) {
            "dots" -> fields.put("pattern", pattern)
            "orb" -> fields.put("eyes", eyes)
            "glyph" -> fields.put("glyph", cleanFaceGlyph(glyph))
            "robot" -> fields.put("shape", robot).put("face", expression).put("visor", visor)
                .put("shell", shell).put("antenna", antenna).put("ears", ears).put("mouth", mouth).put("blush", blush)
            "matrix" -> fields.put("face", expression)
        }
    }

    fun themed(theme: String): FaceStyle {
        if (this.theme == theme || theme !in FaceOptions.offeredThemes) return this
        return copy(theme = theme, tile = when {
            theme in listOf("hq", "shape", "matrix") -> "none"
            tile == "none" -> "dark"
            else -> tile
        })
    }

    companion object {
        private val retiredTones = mapOf("butter" to "peach", "lime" to "grass", "rose" to "pink", "caramel" to "cocoa")
        val shapeForms = FaceOptions.forms
        val shapeTones = FaceOptions.shapeColors
        val tiles = listOf("none", "dark", "light", "color")
        fun read(raw: JSONObject): FaceStyle {
            fun pick(field: String, allowed: List<String>, fallback: String) =
                raw.text(field).takeIf { it in allowed } ?: fallback
            val theme = raw.text("theme").takeIf { it in FaceOptions.offeredThemes }
                ?: if (raw.text("shape") in FaceOptions.shapes || raw.text("face") in FaceOptions.faces) "robot" else "hq"
            if (theme == "hq" || raw.text("theme") == "persona") return FaceStyle()
            val tile = when {
                theme == "matrix" || theme == "shape" && raw.optInt("v") < 6 -> "none"
                theme == "shape" -> pick("tile", tiles, "none")
                else -> pick("tile", tiles.drop(1), "dark")
            }
            val base = FaceStyle(theme, tile)
            return when (theme) {
                "dots" -> base.copy(pattern = pick("pattern", FaceOptions.patterns, "face"))
                "glyph" -> base.copy(glyph = cleanFaceGlyph(raw.text("glyph")))
                "orb" -> base.copy(eyes = raw.opt("eyes") != false)
                "robot" -> base.copy(
                    robot = pick("shape", FaceOptions.shapes, "blob"),
                    expression = pick("face", FaceOptions.faces, "pill"),
                    visor = pick("visor", FaceOptions.visors, "band"),
                    shell = pick("shell", FaceOptions.shells, "ink"),
                    antenna = pick("antenna", FaceOptions.antennas, "none"),
                    ears = pick("ears", FaceOptions.ears, if (raw.opt("headset") == true) "headset" else "none"),
                    mouth = pick("mouth", FaceOptions.mouths, "none"), blush = raw.opt("blush") == true,
                )
                "matrix" -> base.copy(expression = pick("face", FaceOptions.faces, "pill"))
                else -> base
            }
        }
    }
}

internal fun faceEmoji(value: Int) = value in 0x1f000..0x1faff || value in 0x2600..0x27bf ||
    value in 0x2300..0x23ff || value in 0x2b00..0x2bff || value in setOf(0xa9, 0xae, 0x2122, 0x3030, 0x303d, 0x3297, 0x3299)

/** Preserve linked emoji, modifiers and flag pairs. Never render arbitrary profile text as part of a picture. */
internal fun cleanFaceGlyph(value: String): String {
    val points = value.trim().take(64).codePoints().toArray()
    val start = points.indexOfFirst(::faceEmoji)
    if (start < 0) return buildString {
        for (p in points.filter { Character.isLetterOrDigit(it) }.take(2)) appendCodePoint(p)
    }.ifEmpty { "✨" }
    return buildString {
        appendCodePoint(points[start])
        var i = start + 1
        if (points[start] in 0x1f1e6..0x1f1ff && i < points.size && points[i] in 0x1f1e6..0x1f1ff)
            appendCodePoint(points[i++])
        while (i < points.size) {
            val p = points[i]
            if (p == 0xfe0f || p in 0x1f3fb..0x1f3ff) appendCodePoint(p)
            else if (p == 0x200d && i + 1 < points.size && faceEmoji(points[i + 1])) {
                appendCodePoint(p)
                appendCodePoint(points[++i])
            } else break
            i++
        }
    }
}
