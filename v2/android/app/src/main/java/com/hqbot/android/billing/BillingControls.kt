package com.hqbot.android.billing

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

internal class BillingFolds {
    private val open = mutableStateMapOf<String, Boolean>()
    fun expanded(id: String) = open[id] == true
    fun toggle(id: String) { open[id] = !expanded(id) }
}

@Composable
internal fun BillingSection(title: String) {
    Text(title, Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 17.dp, bottom = 5.dp)
        .semantics { heading() }, style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun BillingGroup(content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
        color = colors.surfaceContainer, contentColor = colors.onSurface, shape = RoundedCornerShape(14.dp),
        border = if (colors.surface.luminance() > 0.5f) BorderStroke(0.5.dp, colors.outlineVariant) else null,
    ) { Column(Modifier.fillMaxWidth(), content = content) }
}

@Composable
internal fun BillingRule() {
    HorizontalDivider(Modifier.padding(horizontal = 12.dp), thickness = 0.5.dp,
        color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun BillingNote(message: String, alert: Boolean = false) {
    Text(message, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        style = MaterialTheme.typography.bodyMedium,
        color = if (alert) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun BillingStatus(title: String, message: String, icon: ImageVector = Icons.Outlined.Info) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(icon, null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun BillingFact(title: String, value: String?) {
    if (value == null) return
    BoxWithConstraints(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}
        .padding(horizontal = 12.dp, vertical = 8.dp)) {
        val type = MaterialTheme.typography
        val muted = MaterialTheme.colorScheme.onSurfaceVariant
        if (maxWidth < 290.dp * LocalDensity.current.fontScale) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, style = type.bodyMedium, color = muted)
                Text(value, style = type.bodyLarge)
            }
        } else {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(0.46f), style = type.bodyMedium, color = muted)
                Text(value, Modifier.weight(0.54f), style = type.bodyMedium, fontWeight = FontWeight.Medium,
                    textAlign = TextAlign.End)
            }
        }
    }
}

/** All tap and keyboard targets have a visible title. The disclosure never consumes the page's Back. */
@Composable
internal fun BillingDisclosure(
    folds: BillingFolds, id: String, title: String, detail: String? = null,
    icon: ImageVector? = null, content: @Composable ColumnScope.() -> Unit,
) {
    val expanded = folds.expanded(id)
    BillingAction(title, detail, icon, expanded = expanded) { folds.toggle(id) }
    if (expanded) {
        BillingRule()
        Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), content = content)
    }
}

@Composable
internal fun BillingAction(
    title: String, detail: String? = null, icon: ImageVector? = null, expanded: Boolean? = null,
    onClick: () -> Unit,
) {
    val hint = when (expanded) {
        true -> "Collapse $title"
        false -> "Expand $title"
        null -> "Open $title"
    }
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = hint, onClick = onClick)
            .semantics { if (expanded != null) stateDescription = if (expanded) "Expanded" else "Collapsed" }
            .heightIn(min = 52.dp).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(21.dp), tint = MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            if (!detail.isNullOrBlank()) Text(detail, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val arrow = when (expanded) {
            true -> Icons.Outlined.ExpandLess
            false -> Icons.Outlined.ExpandMore
            null -> Icons.AutoMirrored.Outlined.KeyboardArrowRight
        }
        Icon(arrow, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun BillingMeter(
    title: String, reading: String, fraction: Double?, detail: String? = null,
    low: Boolean = false, warning: Boolean = false,
) {
    val colors = MaterialTheme.colorScheme
    val tint = when {
        low -> colors.error
        warning -> colors.tertiary
        else -> colors.primary
    }
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}
        .padding(horizontal = 12.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            if (maxWidth < 290.dp * LocalDensity.current.fontScale || reading.length > 21) {
                Column {
                    Text(title, style = MaterialTheme.typography.bodyMedium)
                    Text(reading, style = MaterialTheme.typography.titleSmall, color = tint)
                }
            } else {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    Text(reading, style = MaterialTheme.typography.titleSmall, color = tint)
                }
            }
        }
        if (fraction != null) {
            // Text above already gives the exact unit and direction to TalkBack.
            LinearProgressIndicator(progress = { fraction.toFloat().coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth().height(6.dp).clearAndSetSemantics {},
                color = tint, trackColor = colors.surfaceContainerHighest)
        }
        if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
    }
}

internal fun joined(vararg words: String?): String? =
    words.filterNotNull().filter { it.isNotBlank() }.joinToString(" · ").ifBlank { null }
