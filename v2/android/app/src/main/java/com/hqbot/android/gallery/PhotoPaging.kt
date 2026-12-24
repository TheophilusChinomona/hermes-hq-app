package com.hqbot.android.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

internal data class PhotoPages(val index: Int, val count: Int, val turn: (Int) -> Unit)

@Composable
internal fun PhotoNavigation(pages: PhotoPages, enabled: Boolean = true) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        FilledTonalIconButton({ pages.turn(-1) }, Modifier.testTag("viewer.previous"),
            enabled = enabled && pages.index > 0) {
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, "Previous photo")
        }
        Text("Photo " + (pages.index + 1) + " of " + pages.count,
            Modifier.testTag("viewer.position").semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.labelLarge)
        FilledTonalIconButton({ pages.turn(1) }, Modifier.testTag("viewer.next"),
            enabled = enabled && pages.index + 1 < pages.count) {
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, "Next photo")
        }
    }
}
