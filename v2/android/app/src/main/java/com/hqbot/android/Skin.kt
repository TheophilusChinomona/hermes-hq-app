package com.hqbot.android

import org.json.JSONObject
import kotlin.math.pow
import kotlin.math.roundToInt

internal const val SKIN = "appearanceSkin"
internal const val CLAW_SKIN = "openClawSkin"
internal const val DESKTOP_LOOK = "desktopLook"
internal const val FOLLOW_GATEWAY_THEME = "followGatewayTheme"
internal const val THEME_PAGE = "theme-picker"

internal data class Skin(
    val id: String, val name: String, val claw: Boolean,
    val light: SkinColors, val dark: SkinColors,
    val desktopLight: SkinColors, val desktopDark: SkinColors,
) {
    fun colors(night: Boolean, desktop: Boolean) = when {
        desktop && night -> desktopDark
        desktop -> desktopLight
        night -> dark
        else -> light
    }
    val fixed get() = light.isDark == dark.isDark
    val modeLabel get() = if (!fixed) "Light and dark" else if (light.isDark) "Dark only" else "Light only"
}

internal val hermesSkinIds by lazy { skins.filterNot { it.claw }.mapTo(linkedSetOf(), Skin::id) }
internal val allSkinIds by lazy { skins.mapTo(linkedSetOf(), Skin::id) }
internal fun skinKey(engine: Engine) = if (engine == Engine.OPENCLAW) CLAW_SKIN else SKIN
internal fun skinsFor(engine: Engine) = if (engine == Engine.OPENCLAW) skins else skins.filterNot { it.claw }

internal fun JSONObject.activeSkin(engine: Engine): Skin {
    val selected = text(skinKey(engine))
    return skins.firstOrNull { it.id == selected && (!it.claw || engine == Engine.OPENCLAW) }
        ?: skins.first { it.id == if (engine == Engine.OPENCLAW) "oc-claw" else "nous" }
}

internal data class SkinColors(
    val page: Int, val text: Int, val muted: Int, val accent: Int, val surface: Int, val pop: Int, val sidebar: Int,
    val bubble: Int, val outgoing: Int, val outgoingText: Int, val code: Int, val codeText: Int, val danger: Int,
    val positive: Int,
) {
    val isDark get() = page.lightness() < .35
    fun readable(high: Boolean, override: Int? = null): SkinColors {
        val body = if (high) 7.0 else 4.5
        val detail = if (high) 6.0 else 4.5
        val backdrop = if (isDark) listOf(page, surface, pop, bubble).maxBy { it.lightness() }
            else listOf(page, surface, pop, bubble).minBy { it.lightness() }
        return copy(
            text = text.readableOn(backdrop, body),
            muted = muted.readableOn(backdrop, detail),
            accent = (override ?: accent).readableOn(backdrop, detail),
            outgoingText = outgoingText.readableOn(outgoing, body),
            codeText = codeText.readableOn(code, body),
            danger = danger.readableOn(backdrop, detail),
            positive = positive.readableOn(backdrop, detail),
        )
    }
}

private fun Int.lightness(): Double {
    fun channel(shift: Int): Double {
        val v = (this ushr shift and 255) / 255.0
        return if (v <= .04045) v / 12.92 else ((v + .055) / 1.055).pow(2.4)
    }
    return .2126 * channel(16) + .7152 * channel(8) + .0722 * channel(0)
}

internal fun Int.skinContrast(other: Int): Double {
    val a = lightness() + .05
    val b = other.lightness() + .05
    return maxOf(a, b) / minOf(a, b)
}

internal fun Int.blendSkin(to: Int, amount: Double): Int {
    fun channel(shift: Int) = (((this ushr shift and 255) * (1.0 - amount) +
        (to ushr shift and 255) * amount).roundToInt().coerceIn(0, 255) shl shift)
    return channel(16) or channel(8) or channel(0)
}

internal fun Int.readableOn(surface: Int, target: Double = 4.5): Int {
    if (skinContrast(surface) >= target) return this
    val pole = if (surface.skinContrast(0) > surface.skinContrast(0xffffff)) 0 else 0xffffff
    var lo = 0.0
    var hi = 1.0
    repeat(9) {
        val mid = (lo + hi) / 2
        if (blendSkin(pole, mid).skinContrast(surface) >= target) hi = mid else lo = mid
    }
    return blendSkin(pole, hi)
}
