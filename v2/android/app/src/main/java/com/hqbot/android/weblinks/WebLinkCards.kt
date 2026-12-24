package com.hqbot.android.weblinks

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.NorthEast
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle

/** Hoist above the lazy list, keyed by the active gateway/profile. Never retain a previous owner's titles. */
@Composable
fun rememberWebLinkPreviews(
    scopeKey: Any,
    preferences: WebLinkPreferences = WebLinkPreferences.LocalCards,
    excludedHosts: Set<String> = emptySet(),
    demo: Boolean = false,
): WebLinkPreviews {
    val hosts = excludedHosts.toSet()
    val owner = remember(scopeKey, preferences, hosts, demo) {
        if (demo) WebLinkPreviews.offlineDemo() else WebLinkPreviews.forDevice(preferences, hosts)
    }
    DisposableEffect(owner) { onDispose { owner.close() } }
    return owner
}

/**
 * One completed reply paragraph. Pass [visible] only for the foreground transcript's visible row
 * when the current data policy allows reads. Composition and list prefetch alone grant nothing.
 */
@Composable
fun WebLinkCard(
    link: WebLink,
    previews: WebLinkPreviews,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    visible: Boolean = false,
) {
    require(link.isCard)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val focusedWindow = LocalWindowInfo.current.isWindowFocused
    var onScreen by remember { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    var pageTitle by remember(previews, link.url, link.presentation) { mutableStateOf(previews.known(link)) }
    val mayLoad = visible && onScreen && focusedWindow && link.presentation == WebLinkPresentation.AddressCard &&
        (previews.isDemo || previews.preferences == WebLinkPreferences.ReviewedTitles)
    LaunchedEffect(previews, link.url, link.presentation, lifecycle, mayLoad) {
        if (mayLoad) lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            previews.title(link, visible = true)?.let { pageTitle = it }
        }
    }

    val caption = link.caption(pageTitle)
    val colors = MaterialTheme.colorScheme
    val density = LocalDensity.current
    // Reserve both lines before the first frame. Font scale may resize the card, title arrival cannot.
    val height = with(density) { 20.sp.toDp() + 16.sp.toDp() } + 22.dp
    val widthLimit = (300 * density.fontScale.coerceIn(1f, 1.5f)).dp
    val glyph = when (link.presentation) {
        WebLinkPresentation.ApprovalCard -> Icons.Outlined.VerifiedUser
        WebLinkPresentation.LabelCard -> Icons.Outlined.Link
        else -> Icons.Outlined.Language
    }
    Surface(
        modifier = modifier.widthIn(max = widthLimit).fillMaxWidth()
            .height(height.coerceAtLeast(52.dp))
            .onGloballyPositioned { onScreen = it.isAttached && !it.boundsInWindow().isEmpty },
        shape = RoundedCornerShape(14.dp),
        color = colors.surfaceContainerLow,
        contentColor = colors.onSurface,
        border = if (focused) BorderStroke(2.dp, colors.primary) else BorderStroke(1.dp, colors.outlineVariant),
    ) {
        BoxWithConstraints(
            Modifier.fillMaxSize()
                .onFocusChanged { focused = it.isFocused }
                .clickable(role = Role.Button, onClickLabel = "Open link") { onOpen(link.url) }
                .semantics { contentDescription = caption.spoken },
        ) {
            val roomForIcon = maxWidth >= 132.dp
            val roomForArrow = maxWidth >= 244.dp && density.fontScale <= 1.35f
            Row(
                Modifier.fillMaxSize().padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (roomForIcon) {
                    Box(
                        Modifier.size(32.dp).background(colors.secondaryContainer, RoundedCornerShape(9.dp)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(glyph, contentDescription = null, modifier = Modifier.size(19.dp), tint = colors.onSecondaryContainer)
                    }
                }
                Column(
                    Modifier.weight(1f).clearAndSetSemantics { },
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = caption.title,
                        style = MaterialTheme.typography.bodyMedium.copy(
                            fontWeight = FontWeight.Medium,
                            lineHeight = 20.sp,
                            textDirection = if (caption.title == link.fallback) TextDirection.Ltr else TextDirection.Content,
                        ),
                        color = colors.onSurface,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis,
                    )
                    caption.subtitle?.let { host ->
                        Text(
                            text = host,
                            style = MaterialTheme.typography.bodySmall.copy(lineHeight = 16.sp, textDirection = TextDirection.Ltr),
                            color = colors.onSurfaceVariant,
                            maxLines = 1,
                            softWrap = false,
                            overflow = TextOverflow.MiddleEllipsis,
                        )
                    }
                }
                if (roomForArrow) {
                    Icon(Icons.Outlined.NorthEast, contentDescription = null, modifier = Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                }
            }
        }
    }
}

/** Inline HTTP(S) links use click annotations only. No URI handler, Intent or WebView is invoked here. */
@Composable
fun WebLinkInlineText(
    run: WebLinkBlock.Text,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
    color: Color = LocalContentColor.current,
    linkColor: Color = MaterialTheme.colorScheme.primary,
) {
    val open by rememberUpdatedState(onOpen)
    val annotated = remember(run, linkColor) {
        val styles = TextLinkStyles(
            style = SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline),
            focusedStyle = SpanStyle(background = linkColor.copy(alpha = 0.16f)),
            pressedStyle = SpanStyle(background = linkColor.copy(alpha = 0.10f)),
        )
        buildAnnotatedString {
            var cursor = 0
            run.links.forEach { link ->
                append(run.markdown, cursor, link.start)
                val annotation = LinkAnnotation.Clickable(
                    tag = "link-" + link.start, styles = styles,
                    linkInteractionListener = { open(link.url) },
                )
                withLink(annotation) { append(link.inlineText) }
                cursor = link.endExclusive
            }
            append(run.markdown, cursor, run.markdown.length)
        }
    }
    Text(annotated, modifier = modifier, color = color, style = style)
}

/**
 * Drop-in for plain text with links. For full Markdown supply [renderText] or consume [WebLinks.blocks]
 * directly in the bubble renderer. Never mount an extra card underneath the same URL.
 */
@Composable
fun WebLinkMessage(
    text: String,
    source: WebLinkSource,
    previews: WebLinkPreviews,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    visible: Boolean = false,
    labels: WebLinkLabels = WebLinkLabels.Inline,
    renderText: (@Composable (WebLinkBlock.Text) -> Unit)? = null,
) {
    val blocks = remember(text, source, previews.preferences, labels) {
        WebLinks.blocks(text, source, previews.preferences, labels)
    }
    val linkColor = if (source == WebLinkSource.UserMessage) LocalContentColor.current else MaterialTheme.colorScheme.primary
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEach { block ->
            when (block) {
                is WebLinkBlock.Card -> WebLinkCard(block.link, previews, onOpen, visible = visible)
                is WebLinkBlock.Text -> if (renderText != null) renderText(block)
                    else WebLinkInlineText(block, onOpen, linkColor = linkColor)
            }
        }
    }
}
