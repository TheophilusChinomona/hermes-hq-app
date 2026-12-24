package com.hqbot.android

import androidx.activity.compose.LocalActivity
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.PathParser
import androidx.core.view.WindowCompat
import org.json.JSONObject

internal val accents = linkedMapOf(
    "violet" to Color(0xFF6751D9), "blue" to Color(0xFF1667D9), "teal" to Color(0xFF007F80),
    "pink" to Color(0xFFC33177), "orange" to Color(0xFFAB4C09), "green" to Color(0xFF287643)
)
internal val faces = linkedMapOf(
    "peach" to Color(0xFFE46645), "teal" to Color(0xFF007F91), "purple" to Color(0xFF785CE5),
    "red" to Color(0xFFD4402C), "pink" to Color(0xFFC8377E), "blue" to Color(0xFF3469CA),
    "green" to Color(0xFF288564), "indigo" to Color(0xFF504BC1), "orange" to Color(0xFFCE5D13),
    "black" to Color(0xFF19181D), "mint" to Color(0xFF008578), "cyan" to Color(0xFF007699)
)
internal val muted: Color @Composable get() = MaterialTheme.colorScheme.onSurfaceVariant
internal val ink: Color @Composable get() = MaterialTheme.colorScheme.onSurface
internal val accent: Color @Composable get() = MaterialTheme.colorScheme.primary
internal val well: Color @Composable get() = MaterialTheme.colorScheme.surfaceContainer
internal val darkMode: Boolean @Composable get() = MaterialTheme.colorScheme.surface.luminance() < .35f
/** Match the grouped mobile canvas for HQ. Other themes and high contrast
 * keep their own surface colors. */
internal val groupedCanvas: Color @Composable get() =
    if (LocalSkin.current.page == 0xffffff && well.skinRgb == 0xf5f5f5) Color(0xfff2f2f7) else well

/** Continue the list color under a transparent status bar only when the list
 * touches it. A sheet, connection warning or other heading owns its own inset. */
@Composable internal fun Modifier.groupedBackground(): Modifier {
    val fill = groupedCanvas
    val insets = WindowInsets.safeDrawing
    var top by remember { mutableFloatStateOf(0f) }
    return onGloballyPositioned { top = it.positionInWindow().y }.drawBehind {
        val extra = top.takeIf { it > 0f && it <= insets.getTop(this) } ?: 0f
        drawRect(fill, Offset(0f, -extra), Size(size.width, size.height + extra))
    }
}

internal fun Color.lift(amount: Float) = androidx.compose.ui.graphics.lerp(this, Color.White, amount)

internal val LocalSkin = staticCompositionLocalOf { skins.first().light.readable(false) }
internal val Int.paintColor get() = Color(0xff000000L or (toLong() and 0xffffffL))
internal val Color.skinRgb get() = toArgb() and 0xffffff

internal fun SkinColors.scheme(high: Boolean): ColorScheme {
    val dark = isDark
    val base = if (dark) darkColorScheme() else lightColorScheme()
    val onTint = text.readableOn(accent)
    val pill = page.blendSkin(accent, if (dark) .25 else .14)
    val edge = page.blendSkin(text, if (high) .48 else .115)
    val dangerFill = page.blendSkin(danger, .15)
    val well = if (surface.skinContrast(page) >= 1.05) surface else page.blendSkin(text, .055)
    val elevated = if (pop.skinContrast(page) >= 1.03) pop else well
    return base.copy(
        primary = accent.paintColor, onPrimary = onTint.paintColor,
        primaryContainer = pill.paintColor, onPrimaryContainer = text.readableOn(pill).paintColor,
        secondary = accent.paintColor, onSecondary = onTint.paintColor,
        secondaryContainer = pill.paintColor, onSecondaryContainer = text.readableOn(pill).paintColor,
        tertiary = positive.paintColor, onTertiary = text.readableOn(positive).paintColor,
        tertiaryContainer = page.blendSkin(positive, .14).paintColor, onTertiaryContainer = text.paintColor,
        background = page.paintColor, onBackground = text.paintColor,
        surface = page.paintColor, onSurface = text.paintColor, surfaceTint = accent.paintColor,
        surfaceContainerLowest = page.paintColor,
        surfaceContainerLow = page.blendSkin(well, .54).paintColor,
        surfaceContainer = well.paintColor,
        surfaceContainerHigh = elevated.paintColor, surfaceContainerHighest = elevated.blendSkin(text, .05).paintColor,
        surfaceVariant = well.paintColor, onSurfaceVariant = muted.paintColor,
        surfaceBright = page.blendSkin(0xffffff, .08).paintColor, surfaceDim = page.blendSkin(0, .08).paintColor,
        outlineVariant = edge.paintColor, outline = muted.paintColor,
        inverseSurface = text.paintColor, inverseOnSurface = page.paintColor, inversePrimary = accent.readableOn(text).paintColor,
        error = danger.paintColor, onError = text.readableOn(danger).paintColor,
        errorContainer = dangerFill.paintColor, onErrorContainer = danger.readableOn(dangerFill).paintColor,
    )
}

@Composable internal fun HqTheme(prefs: JSONObject, engine: Engine = Engine.HERMES, content: @Composable () -> Unit) {
    val night = when (prefs.text("theme")) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
    val high = prefs.optBoolean("contrast")
    val skin = prefs.activeSkin(engine)
    val desktop = prefs.optBoolean(DESKTOP_LOOK)
    val custom = accents[prefs.text("accent")]?.skinRgb
    val palette = remember(skin, night, desktop, high, custom) {
        skin.colors(night, desktop).readable(high, custom)
    }
    val dark = palette.isDark
    val colors = remember(palette, high) { palette.scheme(high) }
    val view = LocalView.current
    val activity = LocalActivity.current
    SideEffect {
        if (!view.isInEditMode && activity != null) {
            WindowCompat.getInsetsController(activity.window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }
    val density = LocalDensity.current
    val scale = prefs.optDouble("scale", 1.0).coerceIn(.85, 1.45).toFloat()
    val quiet = remember { object : HapticFeedback {
        override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) = Unit
    } }
    val feedback = if (prefs.optBoolean("haptics", true)) LocalHapticFeedback.current else quiet
    CompositionLocalProvider(LocalSkin provides palette, LocalDensity provides Density(density.density, density.fontScale * scale),
        LocalSheetLook provides SheetLook(prefs.optBoolean(REDUCE_TRANSPARENCY), high),
        LocalHapticFeedback provides feedback) {
        MaterialTheme(colorScheme = colors, content = content)
    }
}

private class Line(val path: Path, val paint: Paint)
private class HqArtwork(private val data: JSONObject) {
    private val drawings = mutableMapOf<String, List<Line>>()
    fun tone(id: String) = data.child("ink").text(id)
    fun name(id: String): String = if (data.getJSONObject("shapes").has(id)) id
        else data.child("synonyms").text(id).ifEmpty { "more" }
    fun draw(id: String, selected: Boolean): List<Line> = drawings.getOrPut(id + selected) {
        val shapes = data.getJSONObject("shapes")
        val parts = shapes.getJSONArray(name(id)).getJSONArray(if (selected) 1 else 0)
        (0 until parts.length()).map { i ->
            val part = parts.getJSONArray(i)
            val matrix = Matrix()
            for (op in Regex("""(rotate|translate|scale)\(([^)]+)\)""").findAll(part.optString(2))) {
                val p = op.groupValues[2].split(Regex("[, ]+")).map(String::toFloat)
                when (op.groupValues[1]) {
                    "rotate" -> matrix.preRotate(p[0], p.getOrElse(1) { 0f }, p.getOrElse(2) { 0f })
                    "scale" -> matrix.preScale(p[0], p.getOrElse(1) { p[0] })
                    "translate" -> matrix.preTranslate(p[0], p.getOrElse(1) { 0f })
                }
            }
            val outline = PathParser.createPathFromPathData(part.getString(0))!!
            outline.fillType = Path.FillType.EVEN_ODD
            outline.transform(matrix)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                strokeWidth = part.getDouble(1).toFloat()
                style = if (strokeWidth == 0f) Paint.Style.FILL else Paint.Style.STROKE
                strokeCap = Paint.Cap.ROUND
                strokeJoin = Paint.Join.ROUND
            }
            Line(outline, paint)
        }
    }
}

private val LocalArtwork = staticCompositionLocalOf<HqArtwork> { error("HQ artwork not loaded") }
@Composable internal fun hqIconName(id: String) = LocalArtwork.current.name(id)
@Composable internal fun WithArtwork(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val art = remember { HqArtwork(JSONObject(context.assets.open("navigation.json").bufferedReader().use { it.readText() })) }
    val heads = remember { HeadArt(context.assets) }
    CompositionLocalProvider(LocalArtwork provides art, LocalHeads provides heads, content = content)
}

@Composable internal fun HqIcon(id: String, size: Dp = 24.dp, selected: Boolean = false, tint: Color = ink,
                               feature: Boolean = false, modifier: Modifier = Modifier) {
    val art = LocalArtwork.current
    val drawing = remember(id, selected) { art.draw(id, selected) }
    val color = if (feature) {
        val original = faces[art.tone(id)] ?: accent
        if (darkMode) original.lift(.42f) else original
    } else tint
    Canvas(modifier.size(size)) {
        drawIntoCanvas { target ->
            val canvas = target.nativeCanvas
            canvas.save()
            canvas.scale(this.size.width / 24f, this.size.height / 24f)
            drawing.forEach { line ->
                line.paint.color = color.toArgb()
                canvas.drawPath(line.path, line.paint)
            }
            canvas.restore()
        }
    }
}

@Composable internal fun ActionIcon(label: String, art: String, onClick: () -> Unit) {
    IconButton(onClick, Modifier.semantics { contentDescription = label }) { HqIcon(art) }
}
@Composable internal fun ActionIcon(label: String, icon: ImageVector, onClick: () -> Unit) {
    IconButton(onClick) { Icon(icon, label) }
}

/** The parent supplies routing, the account title and pin action. A detail owns its
 * own Back action, so it replaces this header for as long as it is visible. */
internal typealias PageHeader = @Composable (@Composable RowScope.() -> Unit) -> Unit
internal val LocalPageHeader = androidx.compose.runtime.staticCompositionLocalOf<PageHeader?> { null }

@Composable internal fun Header(title: String, subtitle: String = "", back: (() -> Unit)? = null,
                                onTitle: (() -> Unit)? = null, buttonSurface: Boolean = false,
                                strong: Boolean = false, actions: @Composable RowScope.() -> Unit = {}) {
    val spacious = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 380 &&
        LocalDensity.current.fontScale < 1.25f
    val left = if (back == null) 20.dp else if (buttonSurface && spacious) 16.dp else 4.dp
    Row(Modifier.fillMaxWidth().padding(start = left, end = if (buttonSurface && spacious) 16.dp else 12.dp,
        top = 6.dp, bottom = 8.dp).heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) {
            if (buttonSurface) {
                PlateButton(strong) { ActionIcon("Back", Icons.AutoMirrored.Rounded.KeyboardArrowLeft, back) }
                Spacer(Modifier.width(if (spacious) 12.dp else 4.dp))
            } else ActionIcon("Back", Icons.AutoMirrored.Rounded.ArrowBack, back)
        }
        val accountModel = LocalActionModel.current
        val chooser = accountModel?.takeIf { onTitle != null && it.canChooseGateway() }
        var choosing by remember(chooser?.account?.key, title) { mutableStateOf(false) }
        val switch = when {
            chooser != null -> Modifier.testTag("header.gateways").clickable(role = Role.Button,
                onClickLabel = "Switch gateway") { choosing = true }
            onTitle != null -> Modifier.semantics {
                customActions = listOf(CustomAccessibilityAction("Open Gateways") { onTitle(); true })
            }
            else -> Modifier
        }
        Column(Modifier.weight(1f).then(switch)
            .heightIn(min = 48.dp).padding(end = 6.dp), verticalArrangement = Arrangement.Center) {
            Text(title, modifier = Modifier.semantics { heading() }, fontWeight = FontWeight.Bold, fontSize = 23.sp,
                lineHeight = 27.sp, letterSpacing = (-.65).sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (subtitle.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
                Text(subtitle, modifier = Modifier.weight(1f, fill = false), fontSize = 13.sp, lineHeight = 17.sp,
                    color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (chooser != null) Icon(Icons.Rounded.ExpandMore, null, Modifier.size(16.dp), tint = muted)
            }
            if (chooser != null && choosing) GatewaySwitcher(chooser, { choosing = false })
        }
        Row(if (buttonSurface) Modifier.controlPlate(strong) else Modifier,
            verticalAlignment = Alignment.CenterVertically, content = actions)
    }
}

@Composable internal fun Section(label: String, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.padding(start = 20.dp, end = 16.dp, top = 18.dp, bottom = 6.dp).fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f).semantics { heading() }, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = muted)
        trailing()
    }
}

@Composable internal fun LinkRow(label: String, icon: String = "", detail: String = "", onClick: (() -> Unit)? = null,
                                 trailing: (@Composable () -> Unit)? = null) {
    val gap = LocalRowSpacing.current.padding
    Row(Modifier.fillMaxWidth().screenCard().then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick))
        .heightIn(min = (38 + gap * 2).dp).padding(horizontal = 20.dp, vertical = gap.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon.isNotBlank()) {
            HqIcon(icon, feature = true)
            Spacer(Modifier.width(14.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(label, fontWeight = FontWeight.Medium, fontSize = 17.sp)
            if (detail.isNotEmpty()) Text(detail, color = muted, style = MaterialTheme.typography.bodyMedium)
        }
        Spacer(Modifier.width(8.dp))
        if (trailing != null) trailing()
        else if (onClick != null) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = muted.copy(alpha = .7f))
    }
}

@Composable internal fun Segments(options: List<String>, selected: Int, choose: (Int) -> Unit) {
    // Keep selection visible on palettes that use the same surface and track.
    val track = if (darkMode) ink.copy(alpha = .09f).compositeOver(MaterialTheme.colorScheme.surface) else well
    val selectedFill = if (darkMode) ink.copy(alpha = .2f).compositeOver(track) else MaterialTheme.colorScheme.surface
    // The visible track is shorter than the targets. Let long labels increase both.
    Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
        Box(Modifier.matchParentSize().padding(vertical = 7.dp).background(track, CircleShape))
        Row(Modifier.fillMaxWidth().selectableGroup().padding(horizontal = 2.dp).height(IntrinsicSize.Min)) {
            options.forEachIndexed { index, word ->
                val chosen = index == selected
                Box(Modifier.weight(1f).fillMaxHeight().heightIn(min = 48.dp)
                    .selectable(selected = chosen, role = Role.Tab, onClick = { choose(index) })
                    .padding(vertical = 9.dp), contentAlignment = Alignment.Center) {
                    if (chosen) {
                        Box(Modifier.matchParentSize().background(selectedFill, CircleShape))
                    }
                    Text(word, Modifier.padding(horizontal = 4.dp, vertical = 4.dp), textAlign = TextAlign.Center,
                        fontSize = 14.sp, lineHeight = 19.sp, letterSpacing = 0.sp,
                        fontWeight = if (chosen) FontWeight.SemiBold else FontWeight.Normal)
                }
            }
        }
    }
}

@Composable internal fun SearchField(value: String, hint: String, onValue: (String) -> Unit,
                                     emptyText: String = hint, end: @Composable (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp).clip(CircleShape).background(well)
        .heightIn(min = 48.dp).padding(start = 16.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        val prompt = if (hint == "Search pages and settings" && LocalDensity.current.fontScale >= 1.3f)
            "Search HQ" else emptyText
        HqIcon("search", 21.dp, tint = muted)
        Spacer(Modifier.width(10.dp))
        val focus = androidx.compose.ui.platform.LocalFocusManager.current
        androidx.compose.foundation.text.BasicTextField(value, onValue, modifier = Modifier.weight(1f).testTag("search-$hint").padding(vertical = 12.dp)
            .semantics { contentDescription = hint },
            singleLine = true, textStyle = MaterialTheme.typography.bodyLarge.copy(color = ink),
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                imeAction = androidx.compose.ui.text.input.ImeAction.Search),
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { focus.clearFocus() }),
            cursorBrush = androidx.compose.ui.graphics.SolidColor(accent), decorationBox = { field ->
                if (value.isEmpty()) Text(prompt, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                field()
            })
        if (value.isNotEmpty()) ActionIcon("Clear search", Icons.Rounded.Close) { onValue("") }
        end?.invoke()
    }
}

@Composable internal fun EmptyState(title: String, detail: String, action: String = "", onClick: () -> Unit = {}) {
    Column(Modifier.fillMaxWidth().padding(26.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, textAlign = TextAlign.Center, fontWeight = FontWeight.SemiBold, fontSize = 19.sp)
        Text(detail, color = muted, textAlign = TextAlign.Center)
        if (action.isNotEmpty()) TextButton(onClick) { Text(action) }
    }
}

@Composable internal fun MenuButton(label: String, items: @Composable ColumnScope.(close: () -> Unit) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        ActionIcon(label, Icons.Rounded.MoreHoriz) { expanded = true }
        DropdownMenu(expanded, onDismissRequest = { expanded = false }) { items { expanded = false } }
    }
}

@Composable internal fun Choice(title: String, close: () -> Unit, select: () -> Unit) {
    DropdownMenuItem(text = { Text(title) }, onClick = { close(); select() })
}

@Composable internal fun Confirm(title: String, detail: String, action: String, dismiss: () -> Unit,
                                dangerous: Boolean = false, confirm: () -> Unit) {
    AlertDialog(onDismissRequest = dismiss, title = { Text(title) }, text = { Text(detail) },
        confirmButton = { TextButton({ dismiss(); confirm() }) {
            Text(action, color = if (dangerous) MaterialTheme.colorScheme.error else accent)
        } }, dismissButton = { TextButton(dismiss) { Text("Cancel") } })
}
