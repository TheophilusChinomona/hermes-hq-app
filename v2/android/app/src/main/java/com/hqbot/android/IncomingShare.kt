package com.hqbot.android

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Process
import androidx.core.content.IntentCompat
import com.hqbot.android.sharein.MAX_TEXT
import com.hqbot.android.sharein.Recipient
import com.hqbot.android.sharein.ShareSelection

/** Keep one opening in memory. The sender cannot select a Bot, supply a file path or submit a message. */
internal class ShareDraft(val text: String, val files: List<AttachmentSource>) {
    val review = com.hqbot.android.sharein.ReviewMemory(text, files.size)
}

internal suspend fun readShare(context: Context, intent: Intent): ShareDraft {
    val multiple = intent.action == Intent.ACTION_SEND_MULTIPLE
    if (!multiple && intent.action != Intent.ACTION_SEND) throw GatewayError()
    val incoming = if (multiple)
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
    else listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
    val streams = linkedSetOf<Uri>()
    streams.addAll(incoming)
    var text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
    val parts = intent.clipData
    if (parts != null) {
        for (i in 0 until parts.itemCount) {
            val item = parts.getItemAt(i)
            val uri = item.uri
            if (uri != null && uri.scheme == "content") streams.add(uri)
            else if (uri != null && uri.scheme in listOf("https", "http") && text.isBlank()) text = uri.toString()
            else if (uri != null && uri.scheme !in listOf("https", "http")) throw GatewayError("Choose a shared document or photo.")
            if (text.isBlank() && !item.text.isNullOrBlank()) text = item.text.toString()
        }
    }
    if (text.length > MAX_TEXT) throw GatewayError("Shorten the shared message to 200,000 characters.")
    if (streams.size > CHAT_FILE_COUNT) throw GatewayError("Choose up to $CHAT_FILE_COUNT files.")
    val read = Intent.FLAG_GRANT_READ_URI_PERMISSION
    for (uri in streams) {
        // Do not use generally held permissions (such as Calendar) on behalf of another app.
        if (uri.scheme != "content" || uri.authority.isNullOrBlank() || uri.userInfo != null ||
            uri.authority == context.packageName + ".files" || intent.flags and read == 0 ||
            context.checkUriPermission(uri, Process.myPid(), Process.myUid(), read) != PackageManager.PERMISSION_GRANTED)
            throw GatewayError("HQ needs permission to read each item. Share it again from the original app.")
    }
    if (text.isBlank() && streams.isEmpty()) throw GatewayError("Share a message, link, photo or document.")
    return ShareDraft(text, pickSources(context, streams.toList()))
}

internal data class ShareTarget(val recipient: Recipient, val thread: ThreadRef)

internal fun shareTargets(
    bots: List<Bot>, chats: List<ThreadRef>, blocked: Set<String>, hasDraft: (String) -> Boolean
): List<ShareTarget> {
    val roster = bots.groupBy { it.key }.mapNotNull { it.value.singleOrNull() }.filterNot { it.hidden }
    val candidates = chats.groupBy { it.key }.values.mapNotNull { it.singleOrNull() }
    fun usable(ref: ThreadRef) = ref.key !in blocked && !ref.archived && !ref.protected &&
        ref.origin == null && ref.planChat == null
    return buildList {
        val used = mutableSetOf<String>()
        for (bot in roster) {
            val ref = if (bot.primaryChat.isEmpty()) ThreadRef(bot.key, "", "Bot Chat", hidden = true)
                else botConversation(bot, chats) ?: continue
            if (usable(ref) && used.add(ref.key))
                add(ShareTarget(Recipient(bot.key, bot.name,
                    title = ref.title.takeUnless { ref.hidden || ref.fresh || it == "Bot Chat" }.orEmpty(),
                    hasDraft = hasDraft(ref.key)), ref))
        }
        for (chat in candidates) {
            if (chat.fresh || chat.hidden || !usable(chat) || !used.add(chat.key)) continue
            val owner = roster.singleOrNull { it.key == chat.profile } ?: continue
            add(ShareTarget(Recipient(chat.profile, owner.name, chat.sid, chat.title, hasDraft(chat.key)), chat))
        }
    }
}

/** Resolve the reviewed row again against the active profile list, including its canonical session ID. */
internal fun HqModel.shareDirectory(stored: Set<String>): List<ShareTarget> {
    val visible = shortcutRoster(bots, prefs).map(::styled)
    val unavailable = deletingKeys + unconfirmed.values.map { it.thread.key } +
        drafts.filterValues { it.uncertain }.keys + transfers.keys + sending.filterValues { it }.keys
    return shareTargets(visible, ordinaryThreads, unavailable) { key -> drafts[key]?.let { !it.empty } ?: (key in stored) }
}

internal fun ShareDraft.selected(value: ShareSelection): List<AttachmentSource> {
    val indexes = value.fileIndexes
    require(indexes == indexes.distinct().sorted() && indexes.all { it in files.indices })
    require(value.text.length <= MAX_TEXT && (value.text.isNotBlank() || indexes.isNotEmpty()))
    return indexes.map(files::get)
}

internal fun Draft.appendingShare(text: String, picks: List<Picked>): Draft {
    check(!uncertain && picks.size + files.size <= CHAT_FILE_COUNT)
    val url = text.trim().takeIf { it.startsWith("https://", true) && it.none(Char::isWhitespace) }?.let(::attachmentUrl)
    val words = if (url == null) listOf(this.text, text).filter { it.isNotBlank() }.joinToString("\n\n") else this.text
    if (words.length > MAX_TEXT) throw GatewayError("This draft would exceed 200,000 characters.")
    return copy(text = words, files = files + picks, links = if (url == null) links else cleanLinks(links + url))
}
