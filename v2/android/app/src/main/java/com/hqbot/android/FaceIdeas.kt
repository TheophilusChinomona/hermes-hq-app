package com.hqbot.android

import org.json.JSONObject

internal data class FaceSuggestion(val portrait: Portrait, val understood: List<String>)

/** The shared editor's subject and part vocabulary. Only device-local text is used.
 * The regular expressions are shipped with the app, never supplied by profile data. */
internal class FaceIdeas(data: JSONObject) {
    private data class Entry(val match: Regex, val parts: JSONObject, val label: String)
    private fun entries(data: JSONObject, name: String) = data.getJSONArray(name).let { list ->
        List(list.length()) { i ->
            val item = list.getJSONArray(i)
            Entry(Regex(item.getString(0)), item.getJSONObject(1), item.getString(2))
        }
    }
    private val topics = entries(data, "topics")
    private val words = entries(data, "words")
    private val emoji = data.namesOf("glyphs")
    private val shapes = mapOf("🛡️" to "shield", "🌵" to "leaf", "⛅️" to "cloud", "🌙" to "cloud",
        "🪐" to "round", "🧭" to "round", "💻" to "square", "📊" to "square", "📅" to "square",
        "✉️" to "wide", "🕹️" to "wide", "🏡" to "arch", "🚀" to "drop", "🍳" to "pebble", "🛠️" to "hex")
    private val punctuation = Regex("[^\\p{L}\\p{N}\\s.-]+")
    private fun plain(input: String) = input.take(2048).lowercase().replace("’", "").replace("'", "")
        .replace(punctuation, " ")

    private fun JSONObject.overlay(change: JSONObject) {
        for (key in change.keys()) put(key, change.get(key))
    }

    private fun apply(current: Portrait, changes: JSONObject): Portrait {
        val theme = changes.text("theme").ifEmpty { current.style.theme }
        val base = current.style.themed(theme)
        val record = base.record().apply { overlay(changes) }
        val style = FaceStyle.read(record)
        val form = style.formFor(changes.text("form").ifEmpty { current.form })
        val color = changes.text("color")
        val tone = if (style.hq && color !in hqTones && current.tone in hqTones)
            current.tone else style.tintFor(color.ifEmpty { current.tone })
        return Portrait(form, tone, current.seed, false, style)
    }

    fun describe(input: String, current: Portrait): FaceSuggestion? {
        val text = input.take(256)
        val cleaned = plain(text)
        val parts = JSONObject()
        val labels = mutableListOf<String>()
        val glyph = text.codePoints().toArray().indexOfFirst(::faceEmoji)
        topics.firstOrNull { it.match.containsMatchIn(cleaned) }?.let { topic ->
            parts.overlay(topic.parts)
            labels += topic.label
        }
        var themed = false
        for (word in words) if (word.match.containsMatchIn(cleaned)) {
            parts.overlay(word.parts)
            labels += word.label
            themed = themed || word.parts.has("theme")
        }
        if (glyph >= 0) {
            val mark = cleanFaceGlyph(text.substring(text.offsetByCodePoints(0, glyph)))
            labels.add(0, mark)
            parts.put("glyph", mark).put("theme", "glyph")
        } else if (!themed) parts.remove("theme")
        if (parts.text("theme").ifEmpty { current.style.theme } == "hq" && !parts.has("form")) {
            if (parts.text("shape") in listOf("cat", "ghost")) parts.put("form", parts.text("shape"))
            else if (Regex("\\b(leaf|leafy|petal)\\b").containsMatchIn(cleaned)) {
                parts.put("form", "leaf")
                labels += "leaf"
            }
        }
        val form = parts.text("form")
        if (!parts.has("theme") && form in hqForms && form !in FaceOptions.forms) parts.put("theme", "hq")
        when (parts.text("theme")) {
            "dots" -> if (form in listOf("flower", "sun")) parts.put("pattern", "bloom")
            "shape" -> if (!Regex("\\b(dark|night|midnight|light|daylight)\\b").containsMatchIn(cleaned))
                parts.put("tile", "none")
            "matrix" -> for (outline in listOf("tall", "wide", "pebble", "arch", "shield", "leaf", "octagon")) {
                if (outline in cleaned.split(Regex("\\s+"))) {
                    parts.put("form", outline)
                    labels += outline
                }
            }
        }
        if (labels.isEmpty()) return null
        return FaceSuggestion(apply(current, parts), labels.distinct())
    }

    fun suggestions(bot: Bot, theme: String, round: Int): List<Portrait> {
        val source = RandomSequence(faceHash(bot.key + "|" + theme + "|" + round).toInt())
        val text = plain(bot.name + " " + bot.description)
        val topic = topics.firstOrNull { it.match.containsMatchIn(text) }?.parts
        return List(10) { i ->
            val rolled = roll(theme, source)
            if (i >= 5 || topic == null) rolled else {
                val traits = topic.copyObject()
                traits.remove("theme")
                if (theme in listOf("hq", "shape", "matrix")) traits.remove("tile")
                if (theme == "matrix" && i == 0) shapes[traits.text("glyph")]?.let { traits.put("form", it) }
                apply(rolled, traits)
            }
        }
    }

    /** Advance the same draws as rollHead, including choices for parts now retired. */
    fun roll(theme: String, source: RandomSequence): Portrait {
        fun pick(list: List<String>) = list[source.index(list.size)]
        fun weighted(vararg entries: Pair<String, Double>): String {
            var remaining = source.next() * entries.sumOf { it.second }
            for ((option, weight) in entries) {
                remaining -= weight
                if (remaining < 0) return option
            }
            return entries[0].first
        }
        val silhouette = theme == "shape" || theme == "hq"
        var tint = pick(if (theme == "hq") hqTones else if (silhouette) FaceOptions.shapeColors else FaceOptions.themeColors)
        val seed = 1 + source.index(1_000_000)
        val shape = pick(FaceOptions.offeredShapes)
        val face = weighted("visor" to 3.0, "pill" to 3.0, "dots" to 2.0, "happy" to 2.0, "content" to 1.5,
            "bars" to 1.2, "side" to 1.0, "wink" to 1.0, "angry" to .8, "worried" to .8,
            "surprised" to 1.0, "sleepy" to .8, "sparkle" to .7, "heart" to .5, "dizzy" to .4, "scanner" to .8)
        val visor = weighted("band" to 5.0, "goggles" to 2.0, "screen" to 2.0, "none" to 1.0)
        val shell = weighted("ink" to 5.0, "color" to 2.0, "duo" to 1.5, "chrome" to 1.0)
        val antenna = weighted("bulb" to 4.0, "none" to 2.5, "twin" to 1.5, "bolt" to 1.0, "ring" to 1.0)
        val ears = weighted("none" to 4.0, "headset" to 3.0, "bolts" to 1.5, "fins" to 1.5)
        repeat(3) { source.next() } // Mouth, blush, hair
        var pattern = pick(FaceOptions.patterns)
        var tile = weighted("dark" to 3.0, "light" to 2.0, "color" to 2.0)
        val eyes = source.next() < .5
        val glyph = pick(emoji)
        var form = pick(if (theme == "hq") hqForms else FaceOptions.forms)
        source.next()
        if (silhouette) {
            tile = weighted("none" to 8.0, "dark" to 1.5, "color" to 1.0, "light" to .5)
            repeat(5) { source.next() }
        }
        if (theme == "dots") {
            if (source.next() < .45) pattern = "face"
            repeat(2) { source.next() }
        }
        if (theme == "matrix") {
            tint = pick(FaceOptions.shapeColors.filterNot { it == "slate" || it == "paper" })
            form = pick(FaceOptions.outlines)
            repeat(3) { source.next() }
        }
        if (theme == "matrix" || theme == "hq") tile = "none"
        val style = FaceStyle.read(FaceStyle(theme, tile, pattern, glyph, eyes, shape, face, visor, shell, antenna, ears).record())
        return Portrait(form, style.tintFor(tint), seed, false, style)
    }
}
