package com.hqbot.android.services

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hqbot.android.DefaultEffort

internal data class EffortChoice(val value: String, val level: DefaultEffort?) {
    val title get() = level?.title ?: "Default"
    val detail get() = level?.detail ?: "Let Hermes choose"
}

/** Preserve the exact wire values and order of the gateway's menu. Fall back to
 * the ordinary editor when a gateway has a different kind or an unknown level. */
internal fun SettingField.effortChoices(): List<EffortChoice> {
    if (key != "agent.reasoning_effort" || kind !in listOf("string", "text", "enum", "select") ||
        DefaultEffort.read(value) == null) return emptyList()
    val values = options.ifEmpty {
        if (kind == "enum" || kind == "select") return emptyList()
        DefaultEffort.entries.map { it.wire }
    }
    val choices = values.filterNot { required && it.isBlank() }.map { option ->
        EffortChoice(option, if (option.isEmpty()) null else DefaultEffort.read(option) ?: return emptyList())
    }
    if (choices.map { it.level }.distinct().size != choices.size) return emptyList()
    return choices.takeIf { rows -> rows.any { it.value == value || it.level == DefaultEffort.read(value) } }.orEmpty()
}

@Composable
internal fun ReasoningChoices(
    rows: List<EffortChoice>, value: String, enabled: Boolean, onChange: (String) -> Unit,
) {
    val active = rows.firstOrNull { it.value == value } ?: rows.firstOrNull { it.level == DefaultEffort.read(value) }
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().selectableGroup().testTag("bot.effort")) {
        rows.forEachIndexed { index, option ->
            val selected = option == active
            if (index > 0) DividerLine()
            Surface(color = if (selected) colors.primary.copy(alpha = .10f) else Color.Transparent) {
                Row(
                    Modifier.fillMaxWidth().selectable(selected, enabled, role = Role.RadioButton) {
                        if (!selected) onChange(option.value)
                    }.heightIn(min = 60.dp).padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp),
                ) {
                    val strength = option.level?.ordinal ?: 0
                    Canvas(Modifier.size(26.dp, 18.dp)) {
                        val step = size.width / 7f
                        repeat(7) { i ->
                            val height = size.height * (i + 2) / 8f
                            val tint = when {
                                i >= strength -> colors.outlineVariant
                                selected -> colors.primary
                                else -> colors.onSurface
                            }
                            drawRoundRect(tint, Offset(step * i, size.height - height), Size(step * .65f, height),
                                CornerRadius(step * .33f))
                        }
                    }
                    Column(Modifier.weight(1f)) {
                        Text(option.title, style = MaterialTheme.typography.bodyLarge,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                        Text(option.detail, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                    }
                    if (selected) Icon(Icons.Rounded.CheckCircle, null, tint = colors.primary, modifier = Modifier.size(20.dp))
                }
            }
        }
    }
    Hint("How hard the model thinks before answering, for models that support it.")
}
