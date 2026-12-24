package com.hqbot.android

import android.content.Context
import android.net.ConnectivityManager
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.weblinks.*
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject

internal const val LINK_PREVIEWS = "webLinkPreviews"

internal fun previewHosts(accounts: List<Account>) = accounts.mapNotNullTo(mutableSetOf()) { item ->
    // HTTP, WS and SSH addresses can reference the same host. Compare DNS names only.
    ("https://" + item.base.substringAfter("://")).toHttpUrlOrNull()?.host?.trimEnd('.')
}

internal fun linkPreferences(prefs: JSONObject) =
    WebLinkPreferences.fromDeviceValue(prefs.opt(LINK_PREVIEWS) as? String)

@Composable
internal fun rememberLinkCards(m: HqModel, profile: String): WebLinkPreviews {
    val excluded = remember(m.accounts) { previewHosts(m.accounts) }
    val prefs = linkPreferences(m.prefs)
    return rememberWebLinkPreviews(m.account?.key to profile, prefs, excluded, m.engine == Engine.DEMO)
}

@Composable
internal fun LinkPreferences(m: HqModel) {
    SettingAnchor(m, "chat", LINK_PREVIEWS) {
        val current = m.account?.key
        WebLinkPreviewSettings(rememberLinkCards(m, ""), { value ->
            if (m.account?.key == current && !m.switching && m.nav.page == "chat")
                m.set(LINK_PREVIEWS, value.deviceValue)
        }, Modifier.padding(horizontal = 4.dp))
    }
}

private fun canReadTitle(context: Context) = runCatching {
    val service = context.getSystemService(ConnectivityManager::class.java)
    !service.isActiveNetworkMetered ||
        service.restrictBackgroundStatus != ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED
}.getOrDefault(false)

/** Only display blocks are transformed. Search, quoting, exports and replies retain the source. */
@Composable
internal fun LinkedMessage(m: HqModel, row: Bubble, color: Color, previews: WebLinkPreviews,
                           visible: () -> Boolean, menu: () -> Unit) {
    val owner = m.account?.key
    val thread = m.selected?.key
    val user = row.role == "user"
    val enabled = m.prefs.optBoolean("links", true)
    val markup = m.prefs.optBoolean("markdown", true) && !user
    val context = LocalContext.current
    val style = MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp, lineHeight = 23.sp, letterSpacing = 0.sp)
    var target by remember(owner, thread, row.key, row.text, enabled) { mutableStateOf<String?>(null) }
    fun owns() = m.account?.key == owner && thread != null && m.selected?.key == thread && m.inForeground &&
        !m.switching && m.nav.page == "conversation" && m.chat?.rows?.contains(row) == true
    val review: (String) -> Unit = { raw ->
        if (enabled && owns()) {
            val url = webLocation(raw)
            if (url != null) target = url else m.notice = "HQ opens secure HTTPS links only."
        }
    }
    val complete = row.role == "assistant" && !row.partial && !row.failed && !row.commentary
    val blocks = remember(row.text, complete, enabled, user, previews.preferences) {
        if (!enabled || row.partial || !row.text.contains("http", true)) null
        else WebLinks.blocks(row.text, if (complete) WebLinkSource.CompletedReply else WebLinkSource.UserMessage,
            previews.preferences)
    }
    @Composable fun message(value: String, inline: WebLinkBlock.Text?) {
        if (!markup) {
            if (inline != null && inline.links.any { it.label == null })
                WebLinkInlineText(inline, review, style = style, color = color, linkColor = if (user) color else accent)
            else Text(value, color = color, style = style)
        } else com.hqbot.android.rich.RichReply(value, color, markdown = { run ->
            Markdown(run, color, enabled, menu, review)
        }) { text -> if (owns()) m.append(text) }
    }
    if (blocks == null || blocks.size == 1 && blocks[0] is WebLinkBlock.Text) {
        message(row.text, blocks?.singleOrNull() as? WebLinkBlock.Text)
    } else {
        val wantTitle = previews.isDemo || previews.preferences == WebLinkPreferences.ReviewedTitles
        val onScreen by remember(visible) { derivedStateOf { visible() } }
        val eligible = wantTitle && onScreen && m.online && owns() && (previews.isDemo || canReadTitle(context))
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            blocks.forEach { part ->
                when (part) {
                    is WebLinkBlock.Card -> WebLinkCard(part.link, previews, review, Modifier.testTag("chat.link.card"), eligible)
                    is WebLinkBlock.Text -> message(part.markdown, part)
                }
            }
        }
    }
    target?.let { address ->
        ChatLinkReview(m, address, thread, previews.isDemo, ::owns) { target = null }
    }
}

/** The transcript and its library share one explicit destination review. */
@Composable
internal fun ChatLinkReview(
    m: HqModel, address: String, thread: String?, demo: Boolean, owns: () -> Boolean, close: () -> Unit,
) {
    val context = LocalContext.current
    val internal = demo || WebLinkPolicy.metadataUrl(address, previewHosts(m.accounts)) != null
    AlertDialog(onDismissRequest = { close() }, title = { Text(if (demo) "Open sample link?" else "Open this link?") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(address)
                if (demo) Text("This page stays in the sample workspace.")
                else Text("Check the address before you continue.")
            }
        },
        confirmButton = {
            if (!demo) TextButton({
                close()
                if (owns()) external(context, address)
            }) { Text("Open in browser") }
            if (internal) TextButton({
                close()
                if (thread != null && owns()) {
                    val tabs = m.webTabs(thread)
                    val opened = tabs.open(BrowserTab(address = address,
                        title = if (demo) sampleSiteTitle(address) else ""))
                    if (opened === tabs) m.notice = "Close a browser tab before opening another link."
                    else {
                        m.updateWebTabs(thread, opened)
                        m.navigate("browser")
                    }
                }
            }) { Text("Open in HQ") }
        }, dismissButton = { TextButton({ close() }) { Text("Cancel") } })
}
