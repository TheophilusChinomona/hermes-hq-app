package com.hqbot.android.clawinfo

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import java.util.concurrent.atomic.AtomicBoolean

/** The host owns the app bar, account, search destinations and pins. Nested Back stays here. */
@Composable
internal fun ClawInfoPage(
    route: String,
    api: HqApi,
    can: (String) -> Boolean,
    onDraft: (String) -> Unit,
) {
    val access = InfoAccess.snapshot(route, api, can)
    val latestAccess by rememberUpdatedState(access)
    val latestApi by rememberUpdatedState(api)
    val latestCan by rememberUpdatedState(can)
    val latestDraft by rememberUpdatedState(onDraft)
    if (!access.available) {
        InfoMessage(InfoProblem.Access.description)
        return
    }
    key(access) {
        val navigation = remember { InfoNavigation(access) }
        val attached = remember { AtomicBoolean(true) }
        val current = {
            attached.get() && latestAccess == access && access.matches(latestApi)
        }
        DisposableEffect(navigation) {
            onDispose {
                attached.set(false)
                navigation.cancelReview()
            }
        }
        val reader = {
            InfoReader(access, current, { method -> latestCan(method) }) { method, params ->
                val target = latestApi
                requireInfo(current() && access.matches(target) && latestCan(method), InfoProblem.Access)
                target.rpc(method, params)
            }
        }
        InfoWorkspace(navigation, reader)
        navigation.review?.let { review ->
            ReviewExcerpt(review, onCancel = navigation::cancelReview) {
                navigation.insert(latestAccess, {
                    current() && latestCan(InfoRead.MemorySearch.method)
                }) { text -> latestDraft(text) }
            }
        }
    }
}

@Composable
private fun InfoWorkspace(navigation: InfoNavigation, reader: () -> InfoReader) {
    val focus = LocalFocusManager.current
    val root = navigation.root
    val front = navigation.visible
    val back: () -> Unit = {
        focus.clearFocus()
        navigation.back()
    }
    BackHandler(enabled = navigation.handlesBack, onBack = back)
    LaunchedEffect(front, front.generation) { front.load(reader()) }
    BoxWithConstraints(
        Modifier.fillMaxSize().imePadding().testTag(navigation.access.route).onPreviewKeyEvent { event ->
            when {
                event.type != KeyEventType.KeyDown || navigation.review != null -> false
                event.key == Key.Escape && navigation.handlesBack -> {
                    back()
                    true
                }
                (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.F && front.searchable -> {
                    front.focusSearch()
                    true
                }
                (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.R && front.refreshable -> {
                    focus.clearFocus()
                    front.refresh()
                    true
                }
                else -> false
            }
        },
        contentAlignment = Alignment.TopCenter,
    ) {
        val scale = LocalDensity.current.fontScale
        val split = navigation.hasDetails && maxWidth >= 760.dp && maxWidth.value / scale >= 640f
        val compact = maxHeight < 210.dp
        Row(Modifier.widthIn(max = if (split) 1320.dp else 880.dp).fillMaxSize()) {
            if (split) {
                key(root) {
                    InfoPane(navigation, root, compact, true, Modifier.weight(.46f))
                }
                VerticalDivider()
            }
            key(front) {
                InfoPane(navigation, front, compact, split, Modifier.weight(if (split) .54f else 1f))
            }
        }
    }
}

@Composable
private fun InfoPane(
    navigation: InfoNavigation,
    frame: InfoFrame,
    compact: Boolean,
    split: Boolean,
    modifier: Modifier,
) {
    val focus = LocalFocusManager.current
    val isRoot = frame === navigation.root
    val selected = if (isRoot) navigation.trail.firstOrNull()?.request else null
    // In a split view, changing the parent replaces its details before a fresh read starts.
    val activate: () -> Unit = {
        if (frame === navigation.root && navigation.hasDetails) navigation.select(navigation.selected)
    }
    val open: (InfoRow) -> Unit = { item ->
        focus.clearFocus()
        navigation.open(frame, item)
    }
    val refresh: () -> Unit = {
        focus.clearFocus()
        activate()
        frame.refresh()
    }
    val toolbar: @Composable () -> Unit = {
        InfoToolbar(navigation, frame, split, onRefresh = refresh)
    }
    Column(modifier.fillMaxHeight().semantics { paneTitle = frame.title }) {
        if (!compact) toolbar()
        InfoList(
            frame = frame,
            navigation = navigation,
            selected = selected,
            toolbar = if (compact) toolbar else null,
            activate = activate,
            open = open,
            refresh = refresh,
        )
    }
}

@Composable
private fun InfoToolbar(
    navigation: InfoNavigation,
    frame: InfoFrame,
    split: Boolean,
    onRefresh: () -> Unit,
) {
    val focus = LocalFocusManager.current
    val detail = frame !== navigation.root
    val tabs = navigation.tabs.filter { !it.wiki || it == navigation.lastWiki }
    val available = if (detail) emptyList() else tabs
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (detail && split) {
            val close = navigation.trail.size == 1
            IconButton(onClick = { focus.clearFocus(); navigation.back() }) {
                Icon(if (close) Icons.Default.Close else Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = if (close) "Close detail" else "Previous detail")
            }
        }
        if (available.size > 1) {
            LazyRow(
                modifier = Modifier.weight(1f).selectableGroup(),
                state = navigation.tabScroll,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 4.dp),
            ) {
                items(available, key = { if (it.wiki) "wiki" else it.name }) { tab ->
                    val label = if (tab.wiki) "Wiki" else tab.label
                    FilterChip(
                        selected = tab == navigation.selected,
                        onClick = { focus.clearFocus(); navigation.select(tab) },
                        label = { Text(label) },
                        modifier = Modifier.heightIn(min = 48.dp).testTag("clawinfo.tab." + if (tab.wiki) "Wiki" else tab.name),
                    )
                }
            }
        } else {
            Text(
                if (!detail && frame.tab?.wiki == true) "Wiki" else frame.title,
                modifier = Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 10.dp).semantics { heading() },
                style = MaterialTheme.typography.titleMedium,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
        if (frame.page?.filterLabel != null && frame.tab?.remoteSearch != true) {
            IconButton(onClick = {
                if (frame.filtering) {
                    frame.closeFilter()
                    focus.clearFocus()
                } else frame.focusSearch()
            }) {
                Icon(if (frame.filtering) Icons.Default.Close else Icons.Default.Search,
                    contentDescription = if (frame.filtering) "Close filter" else frame.page?.filterLabel)
            }
        }
        if (frame.refreshable) {
            IconButton(onClick = onRefresh, enabled = !frame.loading, modifier = Modifier.testTag("clawinfo.refresh")) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh " + frame.title)
            }
        }
    }
}

@Composable
private fun ReviewExcerpt(review: ExcerptReview, onCancel: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("Review memory excerpt") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(review.excerpt.text, style = MaterialTheme.typography.bodyLarge)
                Text("Add these words to your local chat draft. You can edit them before sending.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag("clawinfo.confirmDraft")) {
                Text("Add to draft")
            }
        },
        dismissButton = { TextButton(onClick = onCancel) { Text("Cancel") } },
    )
}
