package com.hqbot.android.projectlook

/** The display order is also the keyboard traversal order in the picker. */
enum class ProjectIconStyle(val wire: String, val label: String) {
    Outline("outline", "Outline"),
    Solid("solid", "Solid"),
    Ring("ring", "Ring"),
    Disc("disc", "Disc"),
    Tile("tile", "Tile"),
    Letters("letters", "Letters"),
    Emoji("emoji", "Emoji"),
}

internal data class ProjectSymbol(val id: String, val label: String, val glyph: ProjectGlyph?)

private val projectMarks by lazy {
    projectSymbols.entries.flatMap { (style, items) -> items.map { it.id to (style to it) } }.toMap()
}

internal fun findProjectSymbol(id: String?) = projectMarks[id]?.second
internal fun projectSymbolLabel(id: String): String = findProjectSymbol(id)?.label
    ?: id.replace(".fill", "").replace('.', ' ').trim()
        .replaceFirstChar { it.uppercase() }.ifBlank { "Symbol" }

val ProjectAppearance.iconStyle: ProjectIconStyle
    get() = if (emoji != null) ProjectIconStyle.Emoji else projectMarks[symbol]?.first
        ?: ProjectIconStyle.entries.firstOrNull { it.wire == style }
        ?: ProjectIconStyle.Outline

val ProjectAppearance.accessibleLook: String
    get() = if (findProjectSymbol(symbol) != null && emoji == null) summaryLabel + " · " + iconStyle.label
        else summaryLabel

/** Browsing never changes the selected symbol. Shared projectLooks use just the SF identifier. */
internal data class AppearanceDraft(
    val look: ProjectAppearance,
    val section: ProjectIconStyle = look.iconStyle,
) {
    fun chooseStyle(style: ProjectIconStyle) = copy(section = style)

    fun chooseSymbol(item: ProjectSymbol): AppearanceDraft {
        if (item !in projectSymbols[section].orEmpty()) return this
        return copy(look = look.copy(emoji = null, symbol = item.id.takeUnless { it == look.symbol }, style = null))
    }

    fun editEmoji(text: String): AppearanceDraft {
        val mark = oneProjectEmoji(text, look.emoji)
        if (mark == null && look.emoji == null) return this
        return copy(look = look.copy(emoji = mark, symbol = null, style = null), section = ProjectIconStyle.Emoji)
    }

    fun chooseEmoji(item: String): AppearanceDraft = editEmoji(if (look.emoji == item) "" else item)

    fun chooseColor(index: Int?): AppearanceDraft =
        copy(look = look.copy(color = index?.takeIf { it in projectColorNames.indices }))

    fun reset(): AppearanceDraft = AppearanceDraft(look.reset())
}
