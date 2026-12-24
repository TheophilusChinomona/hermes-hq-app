package com.hqbot.android.clawpages

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Phone workboards use stacked card groups. A wider pane keeps each status in a column. */
@Composable
internal fun ClawBoardColumns(
    groups: List<ClawGroup>,
    columns: Int,
    height: Dp,
    horizontal: LazyListState,
    positions: MutableMap<String, LazyListState>,
    open: (ClawLink) -> Unit,
    reader: () -> ClawReader,
) {
    BoxWithConstraints(Modifier.fillMaxWidth().height(height)) {
        val gap = 12.dp
        val visible = minOf(columns, groups.size)
        val hint = if (groups.size > visible) 22.dp else 0.dp
        val width = (maxWidth - gap * (visible - 1) - hint) / visible
        LazyRow(Modifier.fillMaxSize(), state = horizontal, horizontalArrangement = Arrangement.spacedBy(gap)) {
            itemsIndexed(groups) { index, group ->
                val state = positions.getOrPut("$index/${group.title}") { LazyListState() }
                Column(Modifier.width(width).fillMaxHeight()) {
                    ClawHeading("${group.title} · ${group.rows.size}")
                    LazyColumn(
                        Modifier.fillMaxWidth().weight(1f), state = state,
                        verticalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(bottom = 8.dp),
                    ) {
                        itemsIndexed(group.rows) { _, row -> ClawListRow(row, true, true, open, reader) }
                    }
                }
            }
        }
    }
}

/** Still artwork stays decorative. The reported status and schedule carry the full meaning. */
@Composable
internal fun ClawDreamScene(scene: ClawNight) {
    val colors = MaterialTheme.colorScheme
    val sky = colors.surfaceContainerLow
    val glow = colors.primaryContainer
    val accent = colors.primary
    val face = colors.onPrimary
    val active = scene.active == true
    Column(
        Modifier.fillMaxWidth().padding(top = 10.dp)
            .background(Brush.verticalGradient(listOf(sky, glow.copy(alpha = .50f))), RoundedCornerShape(18.dp))
            .padding(horizontal = 16.dp, vertical = 20.dp).semantics(mergeDescendants = true) {},
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Canvas(Modifier.fillMaxWidth().height(118.dp)) {
            val center = Offset(size.width / 2, size.height * .58f)
            val radius = minOf(size.width * .11f, 34.dp.toPx())
            repeat(20) { i ->
                val x = size.width * ((i * 37 + 37) % 100) / 100f
                val y = size.height * ((i * 82 + 53) % 72 + 6) / 100f
                if ((Offset(x, y) - center).getDistance() > radius * 1.65f) {
                    val r = (if (i % 4 == 1) 2.5.dp else 1.2.dp).toPx()
                    val star = accent.copy(alpha = if (active) .55f else .25f)
                    drawLine(star, Offset(x - r, y), Offset(x + r, y), 1.dp.toPx(), StrokeCap.Round)
                    drawLine(star, Offset(x, y - r), Offset(x, y + r), 1.dp.toPx(), StrokeCap.Round)
                }
            }
            val moon = Offset(size.width * .79f, size.height * .20f)
            drawCircle(accent.copy(alpha = .7f), 12.dp.toPx(), moon)
            drawCircle(sky, 10.dp.toPx(), moon + Offset(5.dp.toPx(), -4.dp.toPx()))
            val ink = accent.copy(alpha = if (active) 1f else .72f)
            drawCircle(ink, radius * .94f, center)
            repeat(12) { index ->
                val angle = index * PI / 6
                val petal = center + Offset(cos(angle).toFloat(), sin(angle).toFloat()) * (radius * .82f)
                drawCircle(ink, radius * .30f, petal)
            }
            for (sign in listOf(-1f, 1f)) {
                val eye = center + Offset(radius * .36f * sign, 0f)
                if (active) {
                    drawArc(face, 18f, 144f, false, eye - Offset(radius * .18f, radius * .12f),
                        Size(radius * .36f, radius * .26f), style = Stroke(3.dp.toPx(), cap = StrokeCap.Round))
                } else {
                    drawCircle(face, radius * .11f, eye)
                }
            }
        }
        Text(when (scene.active) {
            true -> "Dreaming is on"
            false -> "Dreaming is off"
            null -> "Dreaming"
        }, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
        scene.next?.let {
            Text("Next dream sweep · $it", style = MaterialTheme.typography.bodyMedium,
                textAlign = TextAlign.Center, color = colors.onSurface)
        }
        scene.zone?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant) }
    }
}
