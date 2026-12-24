package com.hqbot.android

import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.time.Instant

internal enum class TranscriptFormat(val ext: String, val title: String, val mime: String) {
    JSON("json", "JSON", "application/json"),
    MARKDOWN("md", "Markdown", "text/markdown"),
    HTML("html", "HTML", "text/html")
}
internal data class ExportOptions(
    val format: TranscriptFormat = TranscriptFormat.JSON, val name: String = "", val redact: Boolean = true
) {
    fun filename(fallback: String): String {
        val candidate = name.ifBlank { fallback }.replace('\\', '/').substringAfterLast('/')
            .filter { it >= ' ' && it !in ":*?\"<>|\u007f" && Character.getType(it) != Character.FORMAT.toInt() }
            .trim(' ', '.')
        val stem = candidate.substringBeforeLast('.', candidate).trim(' ', '.').ifBlank { "HQ conversation" }
        var title = stem.take(230).dropLastWhile(Char::isHighSurrogate)
        while (title.toByteArray().size > 230) title = title.dropLast(1).dropLastWhile(Char::isHighSurrogate)
        return title + "." + format.ext
    }
    companion object {
        fun parse(command: String): ExportOptions? {
            var format: TranscriptFormat? = null
            var name: String? = null
            var redact = false
            for (part in command.trim().split(Regex("\\s+")).filter { it.isNotBlank() }) {
                val type = when (part.lowercase()) {
                    "json", "snapshot" -> TranscriptFormat.JSON
                    "html" -> TranscriptFormat.HTML
                    "md", "markdown" -> TranscriptFormat.MARKDOWN
                    "redact", "--redact" -> { redact = true; continue }
                    else -> {
                        if (name != null || part.startsWith("--")) return null
                        name = part
                        continue
                    }
                }
                if (format != null) return null
                format = type
            }
            return ExportOptions(format ?: TranscriptFormat.JSON, name.orEmpty(), redact)
        }
    }
}

internal data class TranscriptFile(val name: String, val content: String, val format: TranscriptFormat,
    val owner: String, val chatKey: String, val commandId: String?)
internal data class ExportRequest(val chat: ChatSnapshot, val options: ExportOptions, val commandId: String?)

internal suspend fun exportTranscript(api: MobileGateway, bot: String, request: ExportRequest): TranscriptFile {
    val chat = request.chat
    val option = request.options
    if (chat.thread.profile != api.profile) throw GatewayError("Reopen the conversation to export it.")
    var proposed = "HQ conversation"
    val text = if (api is HermesGateway) {
        if (chat.runtime.isBlank() || chat.thread.fresh) throw GatewayError("Reconnect and open a saved conversation.")
        val reply = api.rpc("session.export", obj("session_id" to chat.runtime, "format" to option.format.ext, "redact" to option.redact))
        if (reply.has("session_id") && reply.text("session_id") !in setOf(chat.runtime, chat.thread.sid)) throw statusError(409)
        val format = reply.text("format")
        if (format.isNotEmpty() && format != option.format.ext &&
            !(option.format == TranscriptFormat.MARKDOWN && format == "markdown") &&
            !(option.format == TranscriptFormat.JSON && format == "snapshot")) throw statusError(400)
        proposed = reply.text("filename")
        (reply.opt("content") as? String)?.takeIf { it.isNotEmpty() }
            ?: throw GatewayError("The gateway did not return a transcript. Nothing was saved.")
    } else withContext(Dispatchers.Default) {
        val turns = chat.rows.filter { it.role in setOf("user", "assistant") && !it.partial }
        if (turns.isEmpty()) throw GatewayError("There are no completed messages to save.")
        fun clean(s: String) = if (option.redact) maskFields(s) else s
        fun html(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
        fun author(turn: Bubble) = if (turn.role == "user") "You" else clean(bot)
        val title = clean(chat.thread.title)
        when (option.format) {
            TranscriptFormat.JSON -> obj("title" to title, "messages" to JSONArray(turns.map {
                obj("role" to it.role, "content" to clean(it.text), "timestamp" to it.time.takeIf { t -> t > 0 }?.let { t -> Instant.ofEpochMilli(t).toString() })
            })).toString(2)
            TranscriptFormat.MARKDOWN -> "# $title\n\n" + turns.joinToString("\n\n") { "## " + author(it) + "\n\n" + clean(it.text) }
            TranscriptFormat.HTML -> "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>" +
                html(title) + "</title><h1>" + html(title) + "</h1>" + turns.joinToString("") {
                    "<h2>" + html(author(it)) + "</h2><p>" + html(clean(it.text)).replace("\n", "<br>") + "</p>"
                }
        }
    }
    if (text.length > 12_000_000) throw GatewayError("This transcript is too large to save on this device.")
    return TranscriptFile(option.filename(proposed), text, option.format, api.accountId, chat.thread.key, request.commandId)
}

/** The document chooser receives only a filename. No temporary cleartext copy is left in the app's files. */
@Composable internal fun TranscriptHost(m: HqModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val save = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val file = m.exportFile ?: return@rememberLauncherForActivityResult
        m.exportFile = null
        val uri = result.data?.data ?: return@rememberLauncherForActivityResult
        if (result.resultCode != android.app.Activity.RESULT_OK || uri.scheme != "content" ||
            file.owner != m.account?.key || file.chatKey != m.selected?.key) return@rememberLauncherForActivityResult
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val stream = context.contentResolver.openOutputStream(uri, "wt") ?: throw GatewayError()
                    stream.bufferedWriter(Charsets.UTF_8).use { it.write(file.content) }
                }
                if (m.account?.key != file.owner) return@launch
                if (file.chatKey == m.selected?.key && file.commandId == m.draft().input &&
                    m.draft().text.trimStart().startsWith("/save") && m.draft().files.isEmpty()) m.edit(Draft())
                m.notice = "Transcript saved."
            } catch (_: Exception) { m.notice = "Couldn’t write the transcript to this location." }
        }
    }
    val pending = m.exportRequest ?: return
    val api = m.api ?: return
    val bot = m.bot?.let(m::styled) ?: return
    var options by remember(pending) { mutableStateOf(pending.options) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf("") }
    val local = api !is HermesGateway
    val cancel = { if (!busy) m.exportRequest = null }
    AlertDialog(onDismissRequest = cancel, title = { Text("Save transcript") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Text(if (local) "Save completed messages loaded in this chat. Tool steps and private prompts stay out of the file."
                else "Save the full transcript returned by the gateway. The file may contain private information.")
            TranscriptFormat.entries.forEach { format ->
                LinkRow(format.title, onClick = { if (!busy) options = options.copy(format = format) },
                    trailing = { RadioButton(options.format == format, null) })
            }
            OutlinedTextField(options.name, { options = options.copy(name = it.take(240)) }, enabled = !busy, singleLine = true,
                label = { Text("Filename") }, placeholder = { Text("HQ conversation") })
            Toggle("Redact sensitive values", options.redact, "Review the file before sharing. Some personal information may remain.") {
                if (!busy) options = options.copy(redact = it)
            }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (failure.isNotEmpty()) Text(failure, color = MaterialTheme.colorScheme.error)
        }
    }, confirmButton = {
        TextButton(onClick = {
            busy = true
            scope.launch {
                try {
                    val file = exportTranscript(api, bot.name, pending.copy(options = options))
                    if (m.exportRequest != pending || api !== m.api || file.chatKey != m.selected?.key) return@launch
                    m.exportFile = file
                    save.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(file.format.mime).putExtra(Intent.EXTRA_TITLE, file.name))
                    m.exportRequest = null
                } catch (e: Exception) {
                    m.exportFile = null
                    failure = e.notice()
                } finally { busy = false }
            }
        }, enabled = !busy) { Text("Choose location") }
    }, dismissButton = { TextButton(cancel, enabled = !busy) { Text("Cancel") } })
}
