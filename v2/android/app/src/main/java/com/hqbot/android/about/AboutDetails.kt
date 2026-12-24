package com.hqbot.android.about

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.FactCheck
import androidx.compose.material.icons.outlined.Call
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/**
 * Bounded content for "whats-new", "privacy" or "licenses" below the host's Settings app bar.
 * Dispatch Up as Back so the reader and active searches can unwind before [onClose] returns to About.
 */
@Composable
fun AboutDetails(
    section: String,
    version: String,
    build: String,
    demo: Boolean,
    onClose: () -> Unit,
) {
    key(section, version, build, demo) {
        Box(Modifier.fillMaxSize().imePadding(), contentAlignment = Alignment.TopCenter) {
            when (val page = AboutSection.fromRoute(section)) {
                AboutSection.WhatsNew -> HighlightsPage(page.title, buildDetails(version, build), onClose)
                AboutSection.Privacy -> PrivacyPage(page.title, demo, onClose)
                AboutSection.Licenses -> LicensesPage(page.title, demo, onClose)
                null -> {
                    BackHandler(onBack = onClose)
                    LazyColumn(Modifier.aboutKeys(onClose), contentPadding = PaddingValues(16.dp)) {
                        item { AboutStatus("This About page is unavailable.") }
                        item { TextButton(onClick = onClose) { Text("Back to About") } }
                    }
                }
            }
        }
    }
}

internal fun Modifier.aboutKeys(back: () -> Unit, find: (() -> Unit)? = null): Modifier =
    onPreviewKeyEvent { event ->
        when {
            event.key == Key.Escape -> {
                if (event.type == KeyEventType.KeyUp) back()
                true
            }
            find != null && event.key == Key.F && (event.isCtrlPressed || event.isMetaPressed) -> {
                if (event.type == KeyEventType.KeyDown) find()
                true
            }
            else -> false
        }
    }

/** Held above the nested reader so the list returns to its query and scroll position. */
internal class AboutListState(val scroll: LazyListState, text: MutableState<String>) {
    var query by text
}

@Composable
internal fun rememberAboutListState(): AboutListState {
    val scroll = rememberLazyListState()
    val text = rememberSaveable { mutableStateOf("") }
    return remember(scroll, text) { AboutListState(scroll, text) }
}

@Composable
internal fun AboutList(
    title: String,
    label: String,
    onBack: () -> Unit,
    state: AboutListState = rememberAboutListState(),
    focusOnEntry: Boolean = true,
    content: LazyListScope.(AboutQuery) -> Unit,
) {
    val filter = remember(state.query) { AboutQuery(state.query) }
    val focus = LocalFocusManager.current
    val input = LocalInputModeManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val scope = rememberCoroutineScope()
    var find by remember {
        mutableStateOf(focusOnEntry && input.inputMode == InputMode.Keyboard &&
            state.scroll.firstVisibleItemIndex == 0 && state.scroll.firstVisibleItemScrollOffset == 0)
    }

    fun back() {
        if (state.query.isEmpty()) {
            focus.clearFocus()
            onBack()
        } else {
            state.query = ""
            find = input.inputMode == InputMode.Keyboard
            scope.launch { state.scroll.scrollToItem(0) }
        }
    }

    BackHandler { back() }
    LazyColumn(
        state = state.scroll,
        modifier = Modifier.widthIn(max = 680.dp).fillMaxSize()
            .semantics { paneTitle = title }
            .aboutKeys(::back) {
                find = true
                scope.launch { state.scroll.scrollToItem(0) }
            },
        contentPadding = PaddingValues(start = 16.dp, top = 8.dp, end = 16.dp, bottom = 28.dp),
    ) {
        // Scroll the field with the page. Large text and a landscape IME can leave very little height.
        item {
            val requester = remember { FocusRequester() }
            LaunchedEffect(find) {
                if (find) {
                    requester.requestFocus()
                    find = false
                }
            }
            OutlinedTextField(
                value = state.query,
                onValueChange = { state.query = it },
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp)
                    .focusRequester(requester).testTag("about.search"),
                singleLine = true,
                label = { Text(label) },
                leadingIcon = if (LocalDensity.current.fontScale <= 1.3f) {
                    { Icon(Icons.Outlined.Search, contentDescription = null) }
                } else null,
                trailingIcon = {
                    if (state.query.isNotEmpty()) {
                        IconButton(onClick = {
                            state.query = ""
                            requester.requestFocus()
                        }) {
                            Icon(Icons.Outlined.Close, "Clear search")
                        }
                    }
                },
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
            )
        }
        content(filter)
    }
}

@Composable
internal fun AboutStatus(message: String, error: Boolean = false) {
    Text(
        message, Modifier.fillMaxWidth().padding(vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium,
    )
}

@Composable
internal fun AboutHeading(title: String) {
    Text(
        title, Modifier.padding(top = 12.dp, bottom = 8.dp).semantics { heading() },
        style = MaterialTheme.typography.titleMedium,
    )
}

@Composable
private fun HighlightsPage(title: String, details: String, onClose: () -> Unit) {
    AboutList(title, "Search highlights", onClose) { filter ->
        val highlights = Highlight.entries.filter { filter.matches(it.title, it.detail) }
        item {
            Column(
                Modifier.fillMaxWidth().padding(vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(DEVELOPMENT_LABEL, color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.labelLarge)
                Text("HQ for Android", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                if (details.isNotEmpty()) {
                    Text(details, Modifier.testTag("whats-new.version"),
                        color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        if (highlights.isEmpty()) item { AboutStatus("No highlights match. Try another search.") }
        items(highlights, key = { it.name }) { highlight -> HighlightRow(highlight) }
        item {
            Button(onClick = onClose, modifier = Modifier.fillMaxWidth().padding(top = 16.dp)) { Text("Done") }
        }
    }
}

@Composable
private fun HighlightRow(feature: Highlight) {
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (LocalDensity.current.fontScale < 1.5f) {
            val icon = when (feature) {
                Highlight.Gateway -> Icons.Outlined.Hub
                Highlight.Chats -> Icons.Outlined.Groups
                Highlight.Tasks -> Icons.AutoMirrored.Outlined.FactCheck
                Highlight.Workspace -> Icons.Outlined.Dashboard
                Highlight.Calls -> Icons.Outlined.Call
                Highlight.Pins -> Icons.Outlined.PushPin
            }
            val colors = MaterialTheme.colorScheme
            val background = when (feature) {
                Highlight.Gateway, Highlight.Workspace -> colors.primaryContainer
                Highlight.Chats, Highlight.Calls -> colors.secondaryContainer
                Highlight.Tasks, Highlight.Pins -> colors.tertiaryContainer
            }
            Surface(shape = MaterialTheme.shapes.medium, color = background) {
                Icon(icon, null, Modifier.padding(10.dp).size(22.dp))
            }
        }
        TopicText(feature.title, feature.detail)
    }
}

@Composable
private fun TopicText(title: String, detail: String) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun PrivacyPage(title: String, demo: Boolean, onClose: () -> Unit) {
    AboutList(title, "Search privacy", onClose) { filter ->
        val device = "On this device"
        val connected = "When you connect"
        val local = devicePrivacy.filter { filter.matches(it, device) }
        val gateway = connectedPrivacy.filter { filter.matches(it, connected) }
        val policy = OfficialPage.Privacy
        val showPolicy = filter.matches(policy.title, if (demo) DEMO_POLICY_MESSAGE else policy.url)
        if (local.isNotEmpty()) item { PrivacyGroup(device, local) }
        if (gateway.isNotEmpty()) item { PrivacyGroup(connected, gateway) }
        if (showPolicy) item { OfficialPageRow(policy, demo) }
        if (local.isEmpty() && gateway.isEmpty() && !showPolicy) {
            item { AboutStatus("No privacy topics match. Try another search.") }
        }
    }
}

@Composable
private fun PrivacyGroup(title: String, topics: List<AboutTopic>) {
    AboutHeading(title)
    Surface(
        Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column {
            topics.forEachIndexed { index, topic ->
                if (index > 0) HorizontalDivider(Modifier.padding(horizontal = 16.dp))
                Box(Modifier.fillMaxWidth().padding(16.dp).semantics(mergeDescendants = true) {}) {
                    TopicText(topic.title, topic.detail)
                }
            }
        }
    }
}
