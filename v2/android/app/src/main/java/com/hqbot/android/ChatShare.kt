package com.hqbot.android

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal const val CHAT_SHARE_MAX = 32_000_000
private const val DIRECT_SHARE = 96_000
private val blankLines = Regex("\n{3,}")
private val positionalKey = Regex("(?:user|assistant)-[0-9]+")
private fun tooLarge(): Nothing = throw GatewayError("This conversation is too long to share. Try Save transcript instead.")

/** Fetch older pages without paging the visible list or using its current Find filter.
 * Bound work even when the gateway sends only non-chat rows. Each page is oldest first. */
internal suspend fun chatShareText(
    chat: ChatSnapshot,
    bot: String,
    page: suspend (Int) -> Pair<List<Bubble>, Int?>,
): String {
    val seen = HashSet<String>()
    val messages = ArrayList<String>()
    val name = bot.trim().ifEmpty { "Hermes" }
    val title = chat.thread.title.trim()
    var length = title.length.toLong()
    var total = 0L
    var batch = chat.rows to chat.older
    var previous = -1
    var pages = 0
    while (true) {
        val (rows, next) = batch
        if (++pages > 1024) tooLarge()
        withContext(Dispatchers.Default) {
            total += rows.size
            if (total > 100_000) tooLarge()
            for (row in rows.asReversed()) {
                if ((row.role != "user" && row.role != "assistant") || row.partial || row.commentary ||
                    row.decisionOnly || row.failed || row.text.isBlank()) continue
                // A fallback index restarts on every page. Only durable IDs can identify an overlap.
                val stable = row.rowId?.toString() ?: row.key.takeUnless { it.isEmpty() || positionalKey.matches(it) }
                if (stable != null && !seen.add(stable)) continue
                val user = row.role == "user"
                val raw = if (user) row.text else replyText(row.text)
                val body = blankLines.replace(raw.trim(), "\n\n")
                if (body.isEmpty()) continue
                val author = if (user) "You" else name
                length += body.length + author.length + 4L
                if (length > CHAT_SHARE_MAX) tooLarge()
                messages += author + ":\n" + body
            }
        }
        if (next == null) break
        if (next < 0 || next <= previous) throw GatewayError("Couldn’t load the full chat. Refresh and try again.")
        previous = next
        batch = page(next)
    }
    if (messages.isEmpty()) throw GatewayError("There are no completed messages to share.")
    return withContext(Dispatchers.Default) {
        messages.asReversed().joinToString("\n\n", prefix = if (title.isBlank()) "" else title + "\n\n", postfix = "\n")
    }
}

internal suspend fun chatShareIntent(context: Context, text: String, current: () -> Boolean): Intent? {
    // A large EXTRA_TEXT can overflow Binder. Offer the same UTF-8 text via a short-lived,
    // read-only stream. It never passes through the clipboard or a plaintext file.
    val bytes = if (text.length <= DIRECT_SHARE) null else withContext(Dispatchers.Default) { text.toByteArray() }
    if (!current()) return null
    if (bytes == null) return Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text)
    }
    if (bytes.size > CHAT_SHARE_MAX) tooLarge()
    val uri = ToolClipboard.share(context, bytes)
    return Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newUri(context.contentResolver, "Conversation", uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
}

@Composable internal fun rememberChatShare(m: HqModel, ref: ThreadRef, bot: String): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val account = m.account?.key
    val api = m.api
    var busy by remember(account, api, ref.key) { mutableStateOf(false) }
    var cached by remember(account, api, ref.key) { mutableStateOf<ChatSnapshot?>(null) }
    fun start(chat: ChatSnapshot) {
        if (busy) return
        val preparing = "Preparing transcript…"
        fun owner() = m.inForeground && !m.switching && account == m.account?.key &&
            m.api === api && m.nav.page == "conversation" && m.selected?.key == ref.key
        fun current() = owner() && m.chat?.let { it.runtime == chat.runtime && it.generation == chat.generation &&
            it.revision == chat.revision && it.rows == chat.rows } == true
        if (!current()) return
        busy = true
        if (chat.older != null) m.notice = preparing
        scope.launch {
            try {
                val text = chatShareText(chat, bot) { offset ->
                    if (!current() || api == null || !m.currentGateway(api) || api.profile != ref.profile)
                        throw statusError(409)
                    when (api) {
                        is HermesGateway -> api.history(ref, offset, chat.runtime)
                        is ClawGateway -> api.earlier(ref, offset)
                        else -> throw GatewayError("Connect to load the full conversation.")
                    }
                }
                if (!current()) throw statusError(409)
                chatShareIntent(context, text, ::current)?.let { send ->
                    context.startActivity(Intent.createChooser(send, "Share"))
                }
            } catch (error: Exception) {
                if (owner()) m.warn(error)
            } finally {
                if (m.account?.key == account && m.notice == preparing) m.notice = ""
                busy = false
            }
        }
    }
    cached?.let { review ->
        Confirm("Share saved messages?", "Only messages saved on this device are available. Reconnect to share the full conversation.",
            "Share saved messages", { cached = null }) { start(review) }
    }
    return {
        val chat = m.chat
        when {
            busy -> Unit
            chat == null || chat.thread.key != ref.key || m.loading[ref.key] == true ->
                m.notice = "Wait for the conversation to finish loading."
            !ref.fresh && (!m.online || chat.runtime.isEmpty()) -> cached = chat.copy(older = null)
            else -> start(chat)
        }
    }
}
