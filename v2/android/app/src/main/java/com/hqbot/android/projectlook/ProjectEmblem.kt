package com.hqbot.android.projectlook

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Resolve only the vector being displayed. SF Symbols names stay in the shared document.
private fun ProjectGlyph.vector(outlined: Boolean): ImageVector = when (this) {
    ProjectGlyph.Heart -> if (outlined) Icons.Outlined.Favorite else Icons.Filled.Favorite
    ProjectGlyph.Bookmark -> if (outlined) Icons.Outlined.Bookmark else Icons.Filled.Bookmark
    ProjectGlyph.Flag -> if (outlined) Icons.Outlined.Flag else Icons.Filled.Flag
    ProjectGlyph.Lock -> if (outlined) Icons.Outlined.Lock else Icons.Filled.Lock
    ProjectGlyph.Bell -> if (outlined) Icons.Outlined.Notifications else Icons.Filled.Notifications
    ProjectGlyph.Tag -> if (outlined) Icons.Outlined.LocalOffer else Icons.Filled.LocalOffer
    ProjectGlyph.Pin -> if (outlined) Icons.Outlined.PushPin else Icons.Filled.PushPin
    ProjectGlyph.Work -> if (outlined) Icons.Outlined.Work else Icons.Filled.Work
    ProjectGlyph.Idea -> if (outlined) Icons.Outlined.Lightbulb else Icons.Filled.Lightbulb
    ProjectGlyph.Cloud -> if (outlined) Icons.Outlined.Cloud else Icons.Filled.Cloud
    ProjectGlyph.Send -> if (outlined) Icons.Outlined.Send else Icons.Filled.Send
    ProjectGlyph.Folder -> if (outlined) Icons.Outlined.Folder else Icons.Filled.Folder
    ProjectGlyph.Tools -> if (outlined) Icons.Outlined.Handyman else Icons.Filled.Handyman
    ProjectGlyph.Build -> if (outlined) Icons.Outlined.Build else Icons.Filled.Build
    ProjectGlyph.Terminal -> if (outlined) Icons.Outlined.Terminal else Icons.Filled.Terminal
    ProjectGlyph.Code -> if (outlined) Icons.Outlined.Code else Icons.Filled.Code
    ProjectGlyph.Phone -> if (outlined) Icons.Outlined.Smartphone else Icons.Filled.Smartphone
    ProjectGlyph.Computer -> if (outlined) Icons.Outlined.Laptop else Icons.Filled.Laptop
    ProjectGlyph.Web -> if (outlined) Icons.Outlined.Language else Icons.Filled.Language
    ProjectGlyph.Server -> if (outlined) Icons.Outlined.Storage else Icons.Filled.Storage
    ProjectGlyph.Design -> if (outlined) Icons.Outlined.Brush else Icons.Filled.Brush
    ProjectGlyph.Sparkles -> if (outlined) Icons.Outlined.AutoAwesome else Icons.Filled.AutoAwesome
    ProjectGlyph.Lightning -> if (outlined) Icons.Outlined.Bolt else Icons.Filled.Bolt
    ProjectGlyph.Document -> if (outlined) Icons.Outlined.Description else Icons.Filled.Description
    ProjectGlyph.Book -> if (outlined) Icons.Outlined.Book else Icons.Filled.Book
    ProjectGlyph.Analytics -> if (outlined) Icons.Outlined.BarChart else Icons.Filled.BarChart
    ProjectGlyph.Finance -> if (outlined) Icons.Outlined.Payments else Icons.Filled.Payments
    ProjectGlyph.Shopping -> if (outlined) Icons.Outlined.ShoppingCart else Icons.Filled.ShoppingCart
    ProjectGlyph.Home -> if (outlined) Icons.Outlined.Home else Icons.Filled.Home
    ProjectGlyph.Nature -> if (outlined) Icons.Outlined.Eco else Icons.Filled.Eco
    ProjectGlyph.Music -> if (outlined) Icons.Outlined.MusicNote else Icons.Filled.MusicNote
    ProjectGlyph.Gaming -> if (outlined) Icons.Outlined.SportsEsports else Icons.Filled.SportsEsports
    ProjectGlyph.Camera -> if (outlined) Icons.Outlined.PhotoCamera else Icons.Filled.PhotoCamera
    ProjectGlyph.Security -> if (outlined) Icons.Outlined.Security else Icons.Filled.Security
    ProjectGlyph.Flame -> if (outlined) Icons.Outlined.LocalFireDepartment else Icons.Filled.LocalFireDepartment
    ProjectGlyph.Star -> if (outlined) Icons.Outlined.StarBorder else Icons.Filled.Star
    ProjectGlyph.Waveform -> if (outlined) Icons.Outlined.GraphicEq else Icons.Filled.GraphicEq
}

// Match SessionColors.rgb. Keep the swatches unchanged, adjusting only ink on low-contrast surfaces.
internal val projectSwatches = projectColorNames.indices.map { Color.hsl(it * 30f, .68f, .58f) }

private val lightFolders = listOf(
    Color(0xFF007AFF), Color(0xFF5856D6), Color(0xFFFF9500), Color(0xFF30B0C7), Color(0xFFAF52DE),
)
private val darkFolders = listOf(
    Color(0xFF0A84FF), Color(0xFF5E5CE6), Color(0xFFFF9F0A), Color(0xFF40C8E0), Color(0xFFBF5AF2),
)
private val lightTiles = listOf(
    Color(0xff7a4db8), Color(0xff248580), Color(0xffad4761),
    Color(0xff428559), Color(0xff94529e), Color(0xff5c708a),
)
private val darkTiles = listOf(
    Color(0xffa880db), Color(0xff57b8b3), Color(0xffd6758f),
    Color(0xff7ab88f), Color(0xffc285c7), Color(0xff94a6bd),
)

internal fun Color.contrastInk(): Color = if (luminance() > .179f) Color.Black else Color.White

private fun Color.against(surface: Color, minimum: Float): Color {
    val background = surface.luminance()
    val end = surface.contrastInk()
    for (step in 0..9) {
        val tone = if (step == 0) this else lerp(this, end, step / 10f)
        val ink = tone.luminance()
        if ((maxOf(ink, background) + .05f) / (minOf(ink, background) + .05f) >= minimum) return tone
    }
    return end
}

/**
 * A decorative mark for a labeled row, button or preview. Pass Modifier.size(...) for the desired
 * square. Its owner supplies the accessible name and can include [ProjectAppearance.summaryLabel].
 */
@Composable
fun ProjectEmblem(name: String, key: String, look: ProjectAppearance, modifier: Modifier = Modifier) {
    val value = remember(look) { look.normalized() }
    val style = value.iconStyle
    val item = findProjectSymbol(value.symbol)
    val glyph = item?.glyph ?: if (value.symbol == "waveform") ProjectGlyph.Waveform else ProjectGlyph.Folder
    val colors = MaterialTheme.colorScheme
    val surface = colors.surface
    val explicit = value.color?.let(projectSwatches::getOrNull)
    val tone = explicit ?: when {
        glyph != ProjectGlyph.Folder && style != ProjectIconStyle.Letters -> colors.onSurfaceVariant
        key.isBlank() -> colors.primary
        style == ProjectIconStyle.Letters ->
            (if (surface.luminance() < .35f) darkTiles else lightTiles)[remember(key) { projectTileIndex(key) }]
        else -> {
            val palette = if (surface.luminance() < .35f) darkFolders else lightFolders
            palette[remember(key) { projectFolderIndex(key) }]
        }
    }
    val letters = if (style == ProjectIconStyle.Letters) item?.label ?: remember(name) { projectInitials(name) } else null
    val softSymbol = value.style == null && value.symbol != null && explicit != null &&
        (style == ProjectIconStyle.Outline || style == ProjectIconStyle.Solid)
    val backdrop = when {
        style == ProjectIconStyle.Emoji && explicit != null -> explicit.copy(alpha = .32f)
        style == ProjectIconStyle.Letters -> tone.copy(alpha = if (surface.luminance() < .35f) .09f else .062f)
        softSymbol -> tone.copy(alpha = .18f)
        else -> Color.Transparent
    }
    val ink = remember(tone, surface, backdrop, style) {
        tone.against(backdrop.compositeOver(surface), if (style == ProjectIconStyle.Letters) 4.5f else 3f)
    }
    BoxWithConstraints(
        modifier.size(36.dp).clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) {
        val side = minOf(maxWidth, maxHeight)
        val frame = when (style) {
            ProjectIconStyle.Ring -> Modifier.border(maxOf(1.dp, side * .07f), ink, CircleShape)
            ProjectIconStyle.Disc -> Modifier.background(tone, CircleShape)
            ProjectIconStyle.Tile -> Modifier.background(tone, RoundedCornerShape(24))
            ProjectIconStyle.Letters -> Modifier.background(backdrop, RoundedCornerShape(24))
            else -> Modifier.background(backdrop, CircleShape)
        }
        Box(Modifier.size(side).then(frame), contentAlignment = Alignment.Center) {
            val mark = value.emoji ?: letters
            if (mark != null) {
                // These are glyphs sized to the icon box. Labels next to the box follow the system font scale.
                val scale = if (value.emoji != null) .68f else .39f
                val font = with(LocalDensity.current) { (side * scale).toSp() }
                Text(
                    mark, maxLines = 1, softWrap = false,
                    style = TextStyle(
                        color = if (letters != null) ink else colors.onSurface,
                        fontSize = font, letterSpacing = 0.sp,
                        fontWeight = if (letters != null) FontWeight.SemiBold else FontWeight.Normal,
                    ),
                )
            } else {
                val filledFrame = style == ProjectIconStyle.Disc || style == ProjectIconStyle.Tile
                val scale = when {
                    filledFrame || style == ProjectIconStyle.Ring -> .63f
                    softSymbol || style == ProjectIconStyle.Letters -> .72f
                    else -> 1f
                }
                Icon(
                    glyph.vector(outlined = style == ProjectIconStyle.Outline),
                    contentDescription = null,
                    modifier = Modifier.size(side * scale),
                    tint = if (filledFrame) tone.contrastInk() else ink,
                )
            }
        }
    }
}
