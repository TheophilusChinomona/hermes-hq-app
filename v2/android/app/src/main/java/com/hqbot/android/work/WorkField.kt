package com.hqbot.android.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.hqbot.android.controlPlate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.ActionPage
import com.hqbot.android.FieldDictation
import com.hqbot.android.LocalActionModel
import com.hqbot.android.PageAction
import com.hqbot.android.PageChatButton
import com.hqbot.android.PageSearchBar
import com.hqbot.android.resting

@Composable
internal fun WorkField(
    page: ActionPage, finder: Finder, hint: String, canCreate: Boolean,
    first: () -> Unit, capture: @Composable () -> Unit,
) {
    val model = LocalActionModel.current
    if (model == null) {
        SearchBox(finder, hint, first)
        if (!finder.open && canCreate) capture()
        return
    }
    val host = LocalWork.current
    DisposableEffect(finder) {
        host.search = finder
        onDispose { if (host.search === finder) host.search = null }
    }
    val action = model.resting(page, canCreate && model.online && !model.readOnly)
    when {
        finder.open || finder.query.isNotEmpty() || action == PageAction.SEARCH ->
            PageSearchBar(model, hint, finder.query, { finder.query = it }, finder.open,
                onCancel = finder::close, onSubmit = first, tag = "work.search")
        action == PageAction.CHAT -> PageChatButton(page, model)
        action == PageAction.CREATE && canCreate -> capture()
    }
}

@Composable
internal fun QuickEntry(
    label: String, value: String, update: (String) -> Unit, action: String, tag: String,
    direct: Boolean = false, enabled: Boolean = true, submit: () -> Unit,
    details: (() -> Unit)? = null, options: @Composable ColumnScope.() -> Unit = {}
) {
    QuickEntryBar(label, value, update, action, tag, direct, enabled && !LocalWork.current.busy, submit, details, options)
}

@Composable
internal fun QuickEntryBar(
    label: String, value: String, update: (String) -> Unit, action: String, tag: String,
    direct: Boolean = false, enabled: Boolean = true, submit: () -> Unit,
    details: (() -> Unit)? = null, options: @Composable ColumnScope.() -> Unit = {}
) {
    val model = LocalActionModel.current
    val ready = enabled && value.isNotBlank()
    val focus = remember { FocusRequester() }
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        options()
        Row(Modifier.fillMaxWidth().controlPlate(model?.prefs?.optBoolean("contrast") == true)
            .heightIn(min = 52.dp).padding(horizontal = 3.dp), verticalAlignment = Alignment.CenterVertically) {
            if (details != null) IconButton(onClick = details, enabled = enabled,
                modifier = Modifier.testTag(tag + ".more")) {
                Box(Modifier.size(39.dp).background(scheme.surfaceContainer, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Outlined.Add, "Open full editor")
                }
            } else Spacer(Modifier.width(14.dp))
            BasicTextField(value, update, modifier = Modifier.weight(1f).focusRequester(focus).testTag(tag)
                .padding(horizontal = 5.dp, vertical = 12.dp).semantics { contentDescription = label },
                singleLine = true, enabled = enabled,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (ready) submit() }),
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = scheme.onSurface),
                cursorBrush = SolidColor(scheme.primary), decorationBox = { field ->
                    if (value.isEmpty()) Text(label, maxLines = 1, color = scheme.onSurfaceVariant, overflow = TextOverflow.Ellipsis)
                    field()
                })
            if (model != null && enabled) FieldDictation("Dictate " + label.lowercase(), model, value, update)
            IconButton(onClick = { if (direct) focus.requestFocus(); submit() },
                enabled = ready, modifier = Modifier.testTag(tag + ".action")) {
                Box(Modifier.size(39.dp).background(if (ready) scheme.primary else scheme.onSurface.copy(alpha = .1f),
                    CircleShape), contentAlignment = Alignment.Center) {
                    Icon(when {
                        direct -> Icons.Outlined.Check
                        tag == "jobs.capture" || tag == "cron.capture" -> Icons.Outlined.MoreTime
                        else -> Icons.Outlined.AddToPhotos
                    }, action, tint = if (ready) scheme.onPrimary else scheme.onSurfaceVariant)
                }
            }
        }
    }
}
