package com.hqbot.android.services

import androidx.compose.ui.platform.testTag

import com.hqbot.android.ActionPage
import com.hqbot.android.LocalActionModel
import com.hqbot.android.PageAction
import com.hqbot.android.PageChatButton
import com.hqbot.android.PageSearchBar
import com.hqbot.android.pullToSearch
import com.hqbot.android.resting

import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.text.method.PasswordTransformationMethod
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.withContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

internal class ServiceData<T : Any> {
    var value by mutableStateOf<T?>(null)
    var loading by mutableStateOf(true)
    var error by mutableStateOf("")
    var attempt by mutableIntStateOf(0)
    private var generation = 0L
    fun retry() { attempt++ }

    // All calls enter on the UI thread. A previous request can still return or
    // finish its cancellation after an explicit refresh has started.
    suspend fun load(gateway: ServiceGateway, failure: String, read: suspend ServiceGateway.() -> T) {
        val owner = ++generation
        loading = true
        error = ""
        try {
            gateway.checkScope()
            val fresh = gateway.read()
            currentCoroutineContext().ensureActive()
            if (owner != generation) return
            gateway.checkScope()
            value = fresh
        } catch (e: CancellationException) {
            currentCoroutineContext().ensureActive()
            if (owner == generation) error = "The read was interrupted. Try again."
        } catch (e: Exception) {
            if (owner == generation) error = e.words(failure)
        } finally {
            if (owner == generation) loading = false
        }
    }
}

@Composable
internal fun <T : Any> readService(
    ui: ServiceUi, subject: Any? = null, failure: String = "Couldn’t load this from Hermes. Check your connection and try again.",
    read: suspend ServiceGateway.() -> T,
): ServiceData<T> {
    val result = remember(ui, subject) { ServiceData<T>() }
    LaunchedEffect(result, ui.version, result.attempt) {
        withContext(Dispatchers.Main) { result.load(ui.gateway, failure, read) }
    }
    return result
}

internal fun LazyListScope.feedback(data: ServiceData<*>, label: String = "Loading…") {
    if (data.loading) item {
        Column(Modifier.padding(vertical = 6.dp)) {
            LinearProgressIndicator(Modifier.fillMaxWidth())
            Hint(label)
        }
    } else if (data.error.isNotEmpty()) item {
        Group {
            Hint(data.error + if (data.value != null) " Showing the previous list." else "", error = true)
            ServiceRow("Try again", icon = Icons.Outlined.Refresh, onClick = data::retry)
        }
    }
}

@Composable
internal fun ServiceList(
    ui: ServiceUi, search: String? = null, refresh: Boolean = true,
    controls: @Composable (() -> Unit)? = null, actionPage: ActionPage? = null, content: LazyListScope.() -> Unit,
) {
    val layer = ui.page
    val model = LocalActionModel.current
    val pageSearch = model != null && actionPage != null
    DisposableEffect(layer, refresh) {
        layer.canRefresh = refresh
        onDispose { layer.canRefresh = true }
    }
    // On a short or heavily scaled display, let the whole header scroll away
    // so it cannot consume the entire area between the app bar and the dock.
    val compact = LocalConfiguration.current.screenHeightDp < 540 || LocalDensity.current.fontScale >= 1.6f
    val header: @Composable () -> Unit = {
        if (search != null && !pageSearch) {
            val focus = LocalFocusManager.current
            val scope = rememberCoroutineScope()
            OutlinedTextField(
                value = layer.query,
                onValueChange = {
                    layer.query = it.take(300)
                    scope.launch { layer.scroll.scrollToItem(0) }
                },
                modifier = Modifier.fillMaxWidth().testTag("service.search").padding(horizontal = 14.dp, vertical = 2.dp),
                leadingIcon = { Icon(Icons.Outlined.Search, null) },
                trailingIcon = if (layer.query.isEmpty()) null else ({
                    IconButton(onClick = { layer.query = "" }) { Icon(Icons.Outlined.Close, "Clear search") }
                }),
                label = { Text(search, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                shape = RoundedCornerShape(12.dp), singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
            )
        }
        controls?.invoke()
    }
    Column(Modifier.fillMaxSize()) {
        if (!compact) header()
        LazyColumn(
            Modifier.fillMaxWidth().weight(1f).pullToSearch(pageSearch && !layer.requestingSearch) {
                layer.requestingSearch = true
            }, state = layer.scroll,
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 28.dp),
        ) {
            if (compact && (search != null || controls != null)) item(key = "service-controls") { Column { header() } }
            content.invoke(this)
        }
        if (model != null && actionPage != null && search != null) {
            val action = model.resting(actionPage)
            if (layer.requestingSearch || layer.query.isNotEmpty() || action == PageAction.SEARCH) {
                PageSearchBar(model, search, layer.query, {
                    layer.query = it.take(300)
                    layer.scroll.requestScrollToItem(0)
                }, layer.requestingSearch, onCancel = {
                    layer.query = ""
                    layer.requestingSearch = false
                    layer.scroll.requestScrollToItem(0)
                })
            } else if (action == PageAction.CHAT) PageChatButton(actionPage, model)
        }
    }
}

@Composable
internal fun Filters(ui: ServiceUi, labels: List<String>, key: String = "section", change: (String) -> Unit = {}) {
    val layer = ui.page
    val chosen = layer.choice(key, labels)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        labels.forEach { label ->
            FilterChip(selected = chosen == label, onClick = {
                layer.choices[key] = label
                // The old tab leaves composition on this click. Reset the
                // shared list for the next layout instead of launching a
                // coroutine owned by the outgoing tab.
                layer.scroll.requestScrollToItem(0)
                change(label)
            }, label = { Text(label) })
        }
    }
}

internal fun ServiceLayer.choice(key: String, labels: List<String>) = choices[key]?.takeIf { it in labels } ?: labels.firstOrNull().orEmpty()

@Composable
internal fun Group(content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth().padding(vertical = 4.dp), shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainer) { Column(content = content) }
}

@Composable
internal fun SectionTitle(label: String) {
    Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.fillMaxWidth()
            .padding(start = 12.dp, end = 12.dp, top = 16.dp, bottom = 5.dp).semantics { heading() })
}

internal fun LazyListScope.section(title: String, content: @Composable ColumnScope.() -> Unit) {
    item {
        if (title.isNotEmpty()) SectionTitle(title)
        Group(content)
    }
}

/** Long catalogs use one lazy item per row, while visually sharing a rounded surface. */
internal fun <T> LazyListScope.entries(title: String, rows: List<T>, row: @Composable (T) -> Unit) =
    keyedEntries(title, rows, null, row)

internal fun <T> LazyListScope.keyedEntries(
    title: String, rows: List<T>, key: ((Int, T) -> Any)?, row: @Composable (T) -> Unit,
) {
    if (rows.isEmpty()) return
    if (title.isNotEmpty()) item { SectionTitle(title) }
    itemsIndexed(rows, key = key) { index, data ->
        val first = index == 0
        val last = index == rows.lastIndex
        val top = if (first) 14.dp else 0.dp
        val bottom = if (last) 14.dp else 0.dp
        Surface(
            Modifier.fillMaxWidth().padding(top = if (first) 4.dp else 0.dp, bottom = if (last) 4.dp else 0.dp),
            shape = RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom),
            color = MaterialTheme.colorScheme.surfaceContainer,
        ) {
            Column {
                row(data)
                if (!last) DividerLine()
            }
        }
    }
}

@Composable
internal fun DividerLine() {
    HorizontalDivider(Modifier.padding(start = 12.dp), thickness = 0.5.dp, color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun ServiceRow(
    title: String, detail: String = "", icon: ImageVector? = null, status: String = "",
    danger: Boolean = false, enabled: Boolean = true, logo: String? = null, onClick: (() -> Unit)? = null,
) {
    val color = when {
        !enabled -> MaterialTheme.colorScheme.onSurfaceVariant
        danger -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.onSurface
    }
    val action = if (onClick != null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        else Modifier.semantics(mergeDescendants = true) {}
    Row(Modifier.fillMaxWidth().then(action).heightIn(min = 52.dp).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (logo != null) ComposioLogo(logo, icon ?: Icons.Outlined.Apps)
        else if (icon != null) Icon(icon, null, Modifier.size(21.dp), tint = if (danger) color else MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = color)
            if (detail.isNotBlank()) Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (status.isNotEmpty()) Text(status, style = MaterialTheme.typography.labelMedium,
                color = if (danger) color else MaterialTheme.colorScheme.primary)
        }
        if (onClick != null && enabled) Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, Modifier.size(19.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun SwitchRow(title: String, checked: Boolean, detail: String = "", enabled: Boolean = true, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 12.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (detail.isNotEmpty()) Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(checked, onCheckedChange = change, enabled = enabled, modifier = Modifier.semantics { contentDescription = title })
    }
}

@Composable
internal fun Hint(text: String, error: Boolean = false) {
    Text(text, style = MaterialTheme.typography.bodyMedium,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp).semantics {
            if (error) liveRegion = LiveRegionMode.Polite
        })
}

@Composable
internal fun Action(title: String, enabled: Boolean = true, danger: Boolean = false, onClick: () -> Unit) {
    Button(onClick, enabled = enabled, modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp).heightIn(min = 48.dp),
        shape = RoundedCornerShape(10.dp),
        colors = if (danger) ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
            contentColor = MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors()) {
        Text(title)
    }
}

@Composable
internal fun Field(
    title: String, value: String, lines: Int = 1, enabled: Boolean = true, number: Boolean = false,
    hint: String = "", limit: Int = 16384, change: (String) -> Unit,
) {
    OutlinedTextField(value, { if (it.length <= limit) change(it) }, label = { Text(title) },
        enabled = enabled, singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else maxOf(lines, 18),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
        shape = RoundedCornerShape(10.dp),
        keyboardOptions = KeyboardOptions(keyboardType = if (number) KeyboardType.Decimal else KeyboardType.Text),
        supportingText = if (hint.isEmpty()) null else ({ Text(hint) }))
}

@Composable
internal fun MenuRow(title: String, selected: String, options: List<String>, label: (String) -> String = { it }, change: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        ServiceRow(title, label(selected), icon = Icons.Outlined.KeyboardArrowDown, enabled = options.isNotEmpty()) { expanded = true }
        DropdownMenu(expanded, { expanded = false }, modifier = Modifier.heightIn(max = 380.dp)) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(label(option)) }, onClick = { expanded = false; change(option) },
                    trailingIcon = { if (selected == option) Icon(Icons.Outlined.Check, "Selected") })
            }
        }
    }
}

/** This input lives only in a SecureOn window. The platform view opts out of autofill,
 * hierarchy state saving, keyboard learning and suggestions, including across rotation. */
@Composable
internal fun SecretInput(label: String, value: String, enabled: Boolean, number: Boolean = false, change: (String) -> Unit) {
    val latest by rememberUpdatedState(change)
    val textColor = MaterialTheme.colorScheme.onSurface.toArgb()
    Text(label, style = MaterialTheme.typography.labelLarge)
    AndroidView(factory = { context ->
        EditText(context).apply {
            isSaveEnabled = false
            isSaveFromParentEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            if (Build.VERSION.SDK_INT >= 30) importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
            setSingleLine(true)
            if (number) {
                inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
            } else {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                // The stock transformation can briefly expose the last typed character.
                transformationMethod = object : PasswordTransformationMethod() {
                    override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                }
            }
            imeOptions = EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI
            contentDescription = label
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable?) { latest(s?.toString().orEmpty()) }
            })
        }
    }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp), onReset = null, onRelease = { it.text?.clear() }, update = {
        it.setTextColor(textColor)
        it.isEnabled = enabled
        if (it.text.toString() != value) {
            it.setText(value)
            it.setSelection(value.length)
        }
    })
}

@Composable
internal fun <T> AppSuggestions(entries: List<T>, name: (T) -> String, pick: (T) -> Unit, logo: ((T) -> String?)? = null) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(8.dp)) {
        val columns = (maxWidth.value / 148f).toInt().coerceIn(1, 4)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            entries.chunked(columns).forEach { chunk ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    chunk.forEach { item ->
                        Surface(onClick = { pick(item) }, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp),
                            color = MaterialTheme.colorScheme.surfaceContainerHigh) {
                            Row(Modifier.heightIn(min = 60.dp).padding(10.dp), verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                val label = name(item)
                                val icon = when {
                                    label.contains("mail", true) -> Icons.Outlined.MailOutline
                                    label.contains("calendar", true) -> Icons.Outlined.Event
                                    label.contains("chat", true) || label.contains("slack", true) -> Icons.Outlined.ChatBubbleOutline
                                    label.contains("git", true) || label.contains("forge", true) -> Icons.Outlined.Code
                                    label.contains("note", true) || label.contains("docs", true) -> Icons.Outlined.Description
                                    label.contains("tasks", true) || label.contains("linear", true) -> Icons.Outlined.Checklist
                                    label.contains("drive", true) || label.contains("cloud", true) -> Icons.Outlined.Cloud
                                    else -> Icons.Outlined.Widgets
                                }
                                val slug = logo?.invoke(item)
                                if (slug != null) ComposioLogo(slug, icon)
                                else Icon(icon, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
                                Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                            }
                        }
                    }
                    repeat(columns - chunk.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}
