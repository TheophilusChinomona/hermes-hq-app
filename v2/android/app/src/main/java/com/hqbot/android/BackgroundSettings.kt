package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

internal const val DENSITY = "rowDensity"
internal const val APP_BACKGROUND = "appBackground"
internal const val CHAT_BACKGROUND = "chatBackground"
internal const val THREAD_BACKGROUNDS = "conversationBackgrounds"
internal const val ACTIVITY_RING = "workingRing"
internal const val TOP_EDGE = "activityEdge"

internal enum class BackgroundPlace(val route: String, val title: String, val wash: Int) {
    APP("app-background", "App Background", 45),
    CHATS("chat-background", "Chat Background", 30),
    THREAD("conversation-background", "This Chat’s Background", 30);

    companion object {
        fun forRoute(route: String) = entries.singleOrNull { it.route == route }
    }
}

internal enum class RowSpacing(val label: String, val padding: Int, val chatGap: Int) {
    Compact("Compact", 5, 4), Standard("Standard", 9, 7), Roomy("Roomy", 14, 13);

    companion object {
        fun read(prefs: JSONObject) = entries.singleOrNull { it.name == prefs.text(DENSITY) } ?: Standard
    }
}

internal enum class CardLook { Off, Tinted, Glass, Solid }

private val presetKey = Regex("[a-z][A-Za-z0-9]{0,35}")
private val photoKey = Regex("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
private val colorCode = Regex("[a-fA-F0-9]{6}")

internal fun washColor(value: String): String? = value.trim().removePrefix("#")
    .takeIf { colorCode.matches(it) }?.uppercase()

internal data class BackdropPreset(val id: String, val title: String, val group: String,
                                   val light: String? = null, val dark: String? = null) {
    fun pigment(isDark: Boolean) = if (isDark) dark else light
    companion object {
        fun read(raw: JSONArray): List<BackdropPreset> {
            val seen = mutableSetOf<String>()
            return raw.objects().mapNotNull {
                val id = it.text("id")
                val title = it.text("title")
                val group = it.text("group")
                if (!presetKey.matches(id) || title.isBlank() || group.isBlank() || !seen.add(id)) null
                else BackdropPreset(id, title, group, washColor(it.text("light")), washColor(it.text("dark")))
            }
        }
    }
}

/** Source identifiers are local selections. A file path or URI is never an allowed source. */
internal data class Backdrop(
    val source: String, val wash: Int, val blur: Boolean = false, val cards: CardLook = CardLook.Tinted,
    val color: String = "", val photo: String = "", val bubble: String = ""
) {
    val active get() = source !in setOf("none", "app", "chats")
    val solid get() = source == "color" || source.startsWith("solid")
    fun choose(id: String, rgb: String = "", file: String = "") = copy(source = id,
        color = if (id == "color") rgb else "", photo = if (id == "photo") file else "")
    fun json() = obj("source" to source, "dim" to wash, "blur" to blur, "cards" to cards.name,
        "color" to color.takeIf { source == "color" }, "photo" to photo.takeIf { source == "photo" },
        "bubble" to bubble.ifEmpty { null })
    fun inherit(picture: Backdrop) = picture.copy(wash = wash, blur = blur, bubble = bubble)

    companion object {
        fun read(prefs: JSONObject, place: BackgroundPlace, chat: String = ""): Backdrop {
            val data = when (place) {
                BackgroundPlace.APP -> prefs.child(APP_BACKGROUND)
                BackgroundPlace.CHATS -> prefs.child(CHAT_BACKGROUND)
                BackgroundPlace.THREAD -> prefs.child(THREAD_BACKGROUNDS).child(chat)
            }
            val missing = when (place) {
                BackgroundPlace.APP -> "none"
                BackgroundPlace.CHATS -> "app"
                BackgroundPlace.THREAD -> "chats"
            }
            val photo = data.text("photo").takeIf { photoKey.matches(it) }
            val color = washColor(data.text("color"))
            val source = data.text("source").takeIf { id ->
                when (id) {
                    "photo" -> photo != null
                    "color" -> color != null
                    "app" -> place != BackgroundPlace.APP
                    "chats" -> place == BackgroundPlace.THREAD
                    else -> presetKey.matches(id)
                }
            } ?: missing
            val wash = data.optInt("dim", place.wash).coerceIn(0, 80)
            val style = CardLook.entries.singleOrNull { it.name == data.text("cards") } ?: CardLook.Tinted
            return Backdrop(source, wash, data.opt("blur") == true, style,
                color.takeIf { source == "color" }.orEmpty(), photo.takeIf { source == "photo" }.orEmpty(),
                data.text("bubble").takeIf { it in accents }.orEmpty())
        }
    }
}

internal fun JSONObject.resolvedBackdrop(place: BackgroundPlace, chat: String = "",
                                         selection: Backdrop = Backdrop.read(this, place, chat)): Backdrop {
    val app = Backdrop.read(this, BackgroundPlace.APP)
    val actual = when (selection.source) {
        "app" -> selection.inherit(app)
        "chats" -> resolvedBackdrop(BackgroundPlace.CHATS).let {
            if (selection.bubble.isNotEmpty()) it.copy(bubble = selection.bubble) else it
        }
        else -> selection
    }
    return if (place != BackgroundPlace.APP && actual.bubble.isEmpty())
        actual.copy(bubble = text("bubble").takeIf { it in accents }.orEmpty()) else actual
}

internal fun JSONObject.withBackdrop(place: BackgroundPlace, chat: String, picture: Backdrop): JSONObject =
    copyObject().apply {
        when (place) {
            BackgroundPlace.APP -> put(APP_BACKGROUND, picture.json())
            BackgroundPlace.CHATS -> put(CHAT_BACKGROUND, picture.json())
            BackgroundPlace.THREAD -> {
                require(chat.isNotBlank())
                val all = child(THREAD_BACKGROUNDS)
                if (picture.source == "chats" && picture.bubble.isEmpty()) all.remove(chat)
                else all.put(chat, picture.json())
                if (all.length() > 0) put(THREAD_BACKGROUNDS, all) else remove(THREAD_BACKGROUNDS)
            }
        }
    }

internal fun JSONObject.backgroundPhotos(): Set<String> = buildSet {
    fun include(item: JSONObject) {
        val value = item.text("photo")
        if (item.text("source") == "photo" && photoKey.matches(value)) add(value)
    }
    include(child(APP_BACKGROUND))
    include(child(CHAT_BACKGROUND))
    val all = child(THREAD_BACKGROUNDS)
    all.keys().forEach { include(all.child(it)) }
}

internal val appearanceFields = setOf(
    SKIN, CLAW_SKIN, BOT_MESSAGE_COLORS, DESKTOP_LOOK, FOLLOW_GATEWAY_THEME, "theme", "accent", "bubble", "scale", "contrast", "tintedChat", "clawLines", "reduceMotion",
    "showFaces", "pinnedLook", "chatsUnder", "chatsUnderStyle", "chatsUnderBots",
    APP_BACKGROUND, CHAT_BACKGROUND, THREAD_BACKGROUNDS, DENSITY, ACTIVITY_RING, TOP_EDGE
)

internal fun JSONObject.resetAppearance() = copyObject().apply { appearanceFields.forEach { remove(it) } }
