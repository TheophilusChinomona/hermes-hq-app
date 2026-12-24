package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp

/** A shared, opaque toolbar surface. Keep every action's full 48 dp touch target. */
@Composable
internal fun Modifier.controlPlate(strong: Boolean = false, shape: Shape = CircleShape): Modifier {
    val shadow = Color.Black.copy(alpha = if (darkMode) .6f else .25f)
    val surface = if (darkMode) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surface
    return shadow(9.dp, shape, clip = false, ambientColor = shadow, spotColor = shadow)
        .clip(shape).background(surface)
        .border(if (strong) 1.dp else .5.dp, ink.copy(alpha = if (strong) .55f else if (darkMode) .12f else .045f), shape)
}

@Composable
internal fun PlateButton(strong: Boolean = false, content: @Composable () -> Unit) {
    Box(Modifier.size(48.dp).controlPlate(strong), contentAlignment = Alignment.Center) { content() }
}
