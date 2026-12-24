package com.hqbot.android.quota

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

@Composable
internal fun ProviderSummary(block: QuotaBlock, index: Int, active: Boolean, toggle: () -> Unit) {
    val interactive = block.gauges.isNotEmpty()
    val shape = RoundedCornerShape(12.dp)
    val fill = MaterialTheme.colorScheme.onSurface.copy(alpha = if (active) .085f else 0f)
    val action = if (interactive) Modifier.clickable(
        role = Role.Button,
        onClickLabel = if (active) "Hide usage and reset details" else "Show usage and reset details",
        onClick = toggle,
    ) else Modifier
    BoxWithConstraints(
        Modifier.fillMaxWidth().testTag("more.usage.provider.$index")
            .clip(shape).background(fill).then(action)
            .clearAndSetSemantics {
                contentDescription = block.summary()
                if (interactive) selected = active
            }
            .heightIn(min = 48.dp)
            .padding(horizontal = 6.dp, vertical = if (interactive) 10.dp else 6.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        val inline = interactive && LocalDensity.current.fontScale <= 1.02f &&
            block.name.length <= 9 && maxWidth >= 312.dp
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            if (inline) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ProviderName(block, Modifier.width(112.dp))
                    Meters(block.gauges, Modifier.weight(1f))
                }
            } else {
                ProviderName(block, Modifier.fillMaxWidth())
                if (interactive) Meters(block.gauges, Modifier.fillMaxWidth().padding(top = 3.dp))
            }
            block.notes.forEach { QuotaNote(it) }
        }
    }
}

@Composable
private fun ProviderName(block: QuotaBlock, modifier: Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        ProviderLogo(block.brand)
        Text(block.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun Meters(gauges: List<Gauge>, modifier: Modifier) {
    BoxWithConstraints(modifier) {
        val scale = LocalDensity.current.fontScale
        val labelWidth = (68 * scale).dp
        val figureWidth = ((if (gauges.any { it.style.precision > 0 }) 66 else 54) * scale).dp
        val wide = scale <= 1.35f && maxWidth >= labelWidth + figureWidth + 62.dp
        val keys = windowKeys(gauges)
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            gauges.forEachIndexed { i, gauge ->
                key(keys[i]) {
                    if (wide && gauge.label.length <= 14) {
                        Row(verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                            MeterLabel(gauge, Modifier.width(labelWidth))
                            UsageTicks(gauge, Modifier.weight(1f))
                            MeterFigure(gauge, Modifier.width(figureWidth))
                        }
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                MeterLabel(gauge, Modifier.weight(1f))
                                MeterFigure(gauge)
                            }
                            UsageTicks(gauge)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MeterLabel(gauge: Gauge, modifier: Modifier) {
    Text(gauge.label, modifier, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun MeterFigure(gauge: Gauge, modifier: Modifier = Modifier) {
    val ink = if (gauge.level == Level.Normal) MaterialTheme.colorScheme.onSurface else meterColors(text = true)[gauge.level]
    Text(
        gauge.remaining, modifier, textAlign = TextAlign.End, color = ink,
        style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
        fontWeight = FontWeight.SemiBold,
    )
}

@Composable
internal fun QuotaNote(note: String) {
    val warn = note.startsWith("Used up") || note.contains("rate limited", ignoreCase = true)
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(
            if (warn) Icons.Filled.Error else Icons.Outlined.Info, null,
            Modifier.padding(top = 2.dp).size(16.dp),
            tint = if (warn) meterColors(text = true).warning else quiet,
        )
        Text(note, style = MaterialTheme.typography.bodyMedium, color = if (warn) MaterialTheme.colorScheme.onSurface else quiet)
    }
}

@Composable
internal fun AccountDetails(block: QuotaBlock, now: Long, exact: Set<String>, toggle: (String) -> Unit) {
    val keys = windowKeys(block.gauges)
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 5.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(block.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold)
        Column {
            block.gauges.forEachIndexed { i, gauge ->
                if (i > 0) HorizontalDivider(Modifier.padding(horizontal = 7.dp), color = MaterialTheme.colorScheme.outlineVariant)
                val id = keys[i]
                key(id) {
                    WindowDetail(gauge, i, now, id in exact) { toggle(id) }
                }
            }
        }
        if (block.shares.isNotEmpty() && block.gauges.any { it.left < 1.0 }) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Text("Share of usage by model", Modifier.semantics { heading() },
                style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            ModelShares(block.shares)
        }
    }
}

@Composable
private fun WindowDetail(gauge: Gauge, index: Int, now: Long, exact: Boolean, toggle: () -> Unit) {
    val use24Hour = DateFormat.is24HourFormat(LocalContext.current)
    val reset = gauge.resetsAt?.let { at ->
        "Resets " + if (exact) quotaClock(at, now, exact = true, use24Hour = use24Hour) else untilReset(at, now)
    }
    val fill = if (exact && reset != null) meterColors()[gauge.level].copy(alpha = .08f) else Color.Transparent
    val action = if (reset == null) Modifier else Modifier.clickable(
        role = Role.Button, onClickLabel = if (exact) "Show time remaining" else "Show exact reset time", onClick = toggle,
    )
    BoxWithConstraints(
        Modifier.fillMaxWidth().testTag("more.usage.window.$index")
            .clip(RoundedCornerShape(16.dp)).background(fill).then(action)
            .clearAndSetSemantics {
                contentDescription = listOfNotNull(gauge.label, "${gauge.remaining} left", gauge.used, reset).joinToString(", ")
                if (reset != null) selected = exact
            }
            .heightIn(min = 48.dp).padding(7.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        val stack = maxWidth.value < 222f * LocalDensity.current.fontScale
        val nameStyle = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
        val usedStyle = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum")
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (stack) {
                Text(gauge.label, style = nameStyle)
                Text(gauge.used, style = usedStyle)
            } else {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(gauge.label, Modifier.weight(1f), style = nameStyle)
                    Text(gauge.used, style = usedStyle)
                }
            }
            if (reset != null) {
                val quiet = MaterialTheme.colorScheme.onSurfaceVariant
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Outlined.Schedule, null, Modifier.size(15.dp), tint = quiet)
                    Text(reset, color = quiet, style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"))
                }
            }
        }
    }
}

@Composable
private fun ModelShares(shares: List<ModelShare>) {
    val colors = meterColors()
    val palette = listOf(MaterialTheme.colorScheme.primary, colors.warning, colors.normal)
    ShareMeter(shares, palette)
    shares.forEachIndexed { index, share ->
        Row(
            Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(8.dp).background(palette[index % palette.size], CircleShape))
            Text(share.model, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            Text(share.formatted(), style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"))
        }
    }
}
