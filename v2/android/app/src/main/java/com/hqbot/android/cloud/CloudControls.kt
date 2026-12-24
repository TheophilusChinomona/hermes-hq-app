package com.hqbot.android.cloud

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The resting HQ face from navigationArt.ts. No spinner or motion is needed to convey state. */
@Composable
internal fun CloudFace(side: Dp, variant: Int = 0) {
    val colors = MaterialTheme.colorScheme
    val (face, eyes) = when (Math.floorMod(variant, 3)) {
        1 -> colors.tertiary to colors.onTertiary
        2 -> colors.secondary to colors.onSecondary
        else -> colors.primary to colors.onPrimary
    }
    val outline = remember {
        Path().apply {
            moveTo(12f, 3.85f)
            cubicTo(15.5f, .6f, 21f, 3.9f, 20.05f, 8.5f)
            cubicTo(24f, 10.15f, 23.6f, 16.4f, 19.2f, 17.2f)
            cubicTo(18.65f, 21.9f, 13.2f, 23.5f, 10.4f, 20.1f)
            cubicTo(6.6f, 22.6f, 1.95f, 19.2f, 3.2f, 14.95f)
            cubicTo(-.35f, 12.4f, 1f, 6.9f, 5.3f, 6.45f)
            cubicTo(6.05f, 3.2f, 9.1f, 2.25f, 12f, 3.85f)
            close()
        }
    }
    Canvas(Modifier.size(side)) {
        scale(size.width / 24f, pivot = Offset.Zero) {
            rotate(-12f, Offset(12f, 12f)) {
                drawPath(outline, face)
                drawCircle(eyes, 1.3f, Offset(9.35f, 11.65f))
                drawCircle(eyes, 1.3f, Offset(15.05f, 11.65f))
            }
        }
    }
}

@Composable
internal fun CloudGroup(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (title != null) {
            Text(title, Modifier.padding(start = 12.dp).semantics { heading() },
                style = MaterialTheme.typography.titleSmall, color = colors.onSurfaceVariant)
        }
        Surface(
            modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp),
            color = colors.surfaceContainerLow, contentColor = colors.onSurface,
            border = if (colors.surface.luminance() > 0.5f) BorderStroke(1.dp, colors.outlineVariant) else null,
        ) { Column(Modifier.fillMaxWidth().padding(vertical = 2.dp), content = content) }
    }
}

@Composable
internal fun CloudDivider() {
    HorizontalDivider(Modifier.padding(horizontal = 12.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun CloudRow(
    title: String,
    detail: String? = null,
    icon: ImageVector? = null,
    destructive: Boolean = false,
    external: Boolean = false,
    face: Int? = null,
    isSelected: Boolean = false,
    onClick: (() -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    val action = if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier
    Row(
        modifier = Modifier.fillMaxWidth().then(action).heightIn(min = 52.dp)
            .semantics(mergeDescendants = true) { if (isSelected) selected = true }
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (face != null) CloudFace(40.dp, face)
        else if (icon != null) Icon(icon, null, Modifier.size(22.dp), tint = if (destructive) colors.error else colors.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, color = if (destructive) colors.error else colors.onSurface,
                style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            if (!detail.isNullOrEmpty()) Text(detail, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
        }
        if (onClick != null) Icon(
            if (external) Icons.Outlined.OpenInNew else Icons.AutoMirrored.Outlined.KeyboardArrowRight,
            if (external) "Opens in browser" else null,
            Modifier.size(20.dp), tint = colors.onSurfaceVariant,
        )
    }
}

@Composable
internal fun CloudFact(label: String, value: String?) {
    if (value.isNullOrEmpty()) return
    BoxWithConstraints(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}
            .padding(horizontal = 12.dp, vertical = 9.dp),
    ) {
        val type = MaterialTheme.typography.bodyMedium
        val muted = MaterialTheme.colorScheme.onSurfaceVariant
        if (maxWidth < 304.dp * LocalDensity.current.fontScale || value.length > 38 || label.length > 24) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(label, style = type, color = muted)
                Text(value, style = type, fontWeight = FontWeight.Medium)
            }
        } else {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(label, Modifier.weight(0.42f), style = type, color = muted)
                Text(value, Modifier.weight(0.58f), style = type, fontWeight = FontWeight.Medium, textAlign = TextAlign.End)
            }
        }
    }
}

@Composable
internal fun CloudAction(
    label: String,
    enabled: Boolean = true,
    primary: Boolean = false,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(9.dp)
    val colors = MaterialTheme.colorScheme
    val modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
    val content: @Composable RowScope.() -> Unit = {
        Text(label, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge)
    }
    if (primary) {
        Button(onClick, modifier, enabled = enabled, shape = shape, content = content,
            colors = if (destructive) ButtonDefaults.buttonColors(containerColor = colors.error, contentColor = colors.onError)
            else ButtonDefaults.buttonColors())
    } else {
        OutlinedButton(onClick, modifier, enabled = enabled, shape = shape, content = content)
    }
}

@Composable
internal fun CloudNote(words: String, error: Boolean = false, announce: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    Text(words, Modifier.fillMaxWidth().semantics {
        if (announce || error) liveRegion = if (error) LiveRegionMode.Assertive else LiveRegionMode.Polite
    }, style = MaterialTheme.typography.bodyMedium, color = if (error) colors.error else colors.onSurfaceVariant)
}

@Composable
internal fun CloudChoice(field: Field, value: String, choose: (String) -> Unit) {
    val options = if (field.required) field.options else listOf("") + field.options
    CloudGroup(field.label) {
        Column(Modifier.selectableGroup()) {
            options.forEachIndexed { index, option ->
                if (index > 0) CloudDivider()
                val chosen = value == option
                Row(
                    Modifier.fillMaxWidth().selectable(chosen, role = Role.RadioButton, onClick = { choose(option) })
                        .heightIn(min = 52.dp).padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    RadioButton(selected = chosen, onClick = null)
                    Column(Modifier.weight(1f)) {
                        Text(if (option.isEmpty()) "Use Portal default" else field.display(option),
                            style = MaterialTheme.typography.bodyLarge)
                        if (field.key in setOf("size", "tier")) {
                            val rate = referenceSize(option)
                            val specification = if (rate == null) "Check current specifications in Nous Portal" else
                                "${rate.memory} GB memory · ${rate.cpus} CPUs · ${rate.disk} GB disk"
                            Text(specification, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        } else if (field.key == "region" && option.isNotEmpty()) {
                            Text(option.uppercase(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun CostApproval(checked: Boolean, demo: Boolean, change: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(value = checked, role = Role.Checkbox, onValueChange = change)
            .heightIn(min = 48.dp).padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Checkbox(checked, onCheckedChange = null)
        Text(if (demo) "I reviewed the sample cost. No money will be spent."
        else "I checked current prices in Nous Portal and approve the charges for this change.",
            Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
    }
}
