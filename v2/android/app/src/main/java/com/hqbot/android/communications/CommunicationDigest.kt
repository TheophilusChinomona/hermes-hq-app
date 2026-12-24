package com.hqbot.android.communications

private const val SERVICES = "Slack|Discord|Teams|Microsoft Teams|Gmail|Mail|Email|Outlook|iMessage|Messages|" +
    "Signal|Telegram|WhatsApp|Messenger|LinkedIn|Voicemail|GitHub|GitLab|Linear|Jira|Calendar|Google Calendar|Sentry|" +
    "PagerDuty|Vercel|Stripe|Zoom|Notion|Figma|Asana|Zendesk|Intercom|Shopify|Front"
private const val BADGE = "DM|direct message|mention|alert|message|notification|email|reply|PR|reminder"
private val boxed = Regex("""(?i)^\[($SERVICES)(?: ($BADGE))?]\s+(.+)$""")
private val delivered = Regex("""(?i)^(?:new |unread )?($SERVICES)(?: ($BADGE))?(?: from (.+))?$""")
private val natural = Regex("""(?i)^(.{1,80}?) (mentioned you|sent you a message|messaged you|replied)(?: in (.{1,80}?))? on ($SERVICES)[:.]?$""")
private val dotted = Regex("""(?i)^($SERVICES) · ([^·]{1,128}) · ([^·]{1,128}) · ([^·]{1,80})$""")
private val source = Regex("""^([^:()]{1,128}?)(?: in ([^:()]{1,128}?))?(?:\s*\(([^()]{1,80})\))?(?::\s*(.*))?$""")
private val meeting = Regex("""(?i)^Meeting in (\d{1,3} (?:min(?:ute)?s?|hours?))\s*[-—:]\s*(.+)$""")
private val field = Regex("""(?i)^(from|sender|where|channel|time|when|date|workspace|severity|subject|title|event|message|body|location|attendees|attachment):\s*(.+)$""")
private val link = Regex("""^(?:\[[^\]\n]{1,80}\]\()?(https://[^\s<>()]+)\)?$""")
private val example = Regex("""(?im)^\s*(?:example|sample|template|e\.g\.|here is an example|for example)\b|^ {4}|^\t|~~~|[\x60]""")
private val symbol = Regex("""^[^\p{L}\p{N}\[*>-]{0,8}(?:[-•]\s+)?""")
private val separator = Regex("""(?m)^---+\s*$""")
private class Fragment(
    val app: String, var sender: String = "", var place: String = "", var time: String = "",
    val badge: String = "", var title: String = "", val body: MutableList<String> = mutableListOf(),
    val readLine: Boolean = false,
)

private fun heading(raw: String): Fragment? {
    if (raw.trimStart().startsWith('>') || raw.length > 2600) return null
    val line = raw.trim().replaceFirst(symbol, "").replace("**", "").trim()
    natural.matchEntire(line)?.groupValues?.let {
        return Fragment(it[4], it[1], it[3], badge = if (it[2].startsWith("mentioned", true)) "Mention" else "")
    }
    dotted.matchEntire(line)?.groupValues?.let { return Fragment(it[1], it[2], it[3], it[4], readLine = true) }
    meeting.matchEntire(line)?.groupValues?.let { return Fragment("Calendar", time = "In " + it[1], title = it[2]) }
    val fields = (boxed.matchEntire(line) ?: delivered.matchEntire(line))?.groupValues ?: return null
    val badge = fields[2].replaceFirstChar { it.uppercase() }
    if (fields[3].isBlank()) return if (badge.isBlank()) null else Fragment(fields[1], badge = badge)
    val parts = source.matchEntire(fields[3])?.groupValues ?: return null
    val place = parts[2].trim().ifEmpty { if (badge.equals("DM", true)) "DM" else "" }
    return Fragment(fields[1], parts[1].trim(), place, parts[3], badge).apply {
        if (parts[4].isNotBlank()) body.add(parts[4].trim())
    }
}

/** Only high-confidence, settled notification prose. Even a perfect match has no submit path. */
internal fun digestCards(scope: CommunicationScope, replyId: String, text: String): List<CommunicationCard> {
    if (text.length !in 1..6400 || !text.safePublic() || example.containsMatchIn(text)) return emptyList()
    val lines = text.lines()
    if (lines.size > 180 || lines.any { it.length > 2600 }) return emptyList()
    fun notes(start: Int, end: Int) = lines.subList(start, end).joinToString("\n").replace(separator, "").trim()
    val cards = mutableListOf<CommunicationCard>()
    val headings = lines.map(::heading)
    val starts = headings.indices.filter { headings[it] != null }
    if (starts.size !in 1..6) return emptyList()
    var cursor = 0
    for ((index, start) in starts.withIndex()) {
        val item = headings[start] ?: return emptyList()
        val limit = starts.getOrNull(index + 1) ?: lines.size
        var url: CommunicationLink? = null
        var workspace = ""
        var severity = ""
        var date = ""
        val facts = mutableListOf<String>()
        val attachments = mutableListOf<String>()
        var i = start + 1
        while (i < limit) {
            val line = lines[i].trim()
            val pair = field.matchEntire(line.replace("**", ""))?.groupValues
            val href = link.matchEntire(line)?.groupValues?.get(1)
            when {
                line.startsWith('>') -> item.body.add(line.drop(1).trim())
                line.isEmpty() && item.body.isEmpty() && lines.getOrNull(i + 1)?.startsWith('>') == true -> Unit
                href != null && url == null -> url = communicationLink(href) ?: break
                pair != null && pair[2].length <= 512 -> {
                    val value = pair[2].trim()
                    when (pair[1].lowercase()) {
                        "from", "sender" -> if (item.sender.isEmpty()) item.sender = value else break
                        "where", "channel" -> if (item.place.isEmpty()) item.place = value else break
                        "time", "when" -> if (item.time.isEmpty()) item.time = value else break
                        "date" -> if (date.isEmpty()) date = value else break
                        "workspace" -> if (workspace.isEmpty()) workspace = value else break
                        "severity" -> if (severity.isEmpty()) severity = value else break
                        "title", "subject", "event" -> if (item.title.isEmpty()) item.title = value else break
                        "message", "body" -> item.body.add(value)
                        "attachment" -> if (attachments.size < 4) attachments.add(value) else break
                        else -> if (facts.size < 4) facts.add(joined(pair[1], value)) else break
                    }
                }
                item.readLine && item.body.isEmpty() && line.isNotEmpty() -> item.body.add(line)
                else -> break
            }
            i++
        }
        val body = item.body.joinToString("\n").trim()
        val event = item.app.endsWith("Calendar", true) && item.title.isNotBlank() && item.time.isNotBlank()
        if (!event && (body.isBlank() || item.sender.isEmpty() && item.title.isEmpty() && item.place.isEmpty()) ||
            body.length > 2800 || item.sender.length > 128 || item.place.length > 128) return emptyList()
        val content = CardContent(service = item.app, from = item.sender, place = item.place, body = body,
            badge = item.badge, title = item.title, workspace = workspace, whenText = joined(date, item.time),
            severity = severity, facts = facts, attachments = attachments, link = url,
            original = text, before = notes(cursor, start), after = if (index == starts.lastIndex) notes(i, lines.size) else "")
        cards.add(CommunicationCard(scope, replyId, "preview:" + sha256(replyId) + ":$index", CommunicationKind.ALERT,
            wireId("n", item.app, item.sender, item.place, body.ifEmpty { item.title }), sha256(text), content, null,
            emptyList(), null, "Preview from chat text. Ask the Bot for a reply card.", prose = true))
        cursor = i
    }
    return cards
}

private val readyDraft = Regex(
    """(?i)(?:(?:your|the) (?:(?:revised|updated|new|corrected) )?(?:[a-z0-9&/-]{1,18} )?(?:draft|text|message|email|reply|note)(?: (?:for|to) [^.!?]{1,60})? is ready(?: (?:to|for) (?:review|send|sending|your review|your approval))?[.!]?(?: nothing(?:['’]s| has) been sent(?: yet)?[.!]?)?|nothing(?:['’]s| has) been sent(?: yet)?[.!]?)""",
)
private val readyAsk = Regex(
    """(?i)(?:(?:your|the) (?:decision|approval|action|confirmation|ask) card is ready(?: above| below| for review)?|waiting (?:on you|for your (?:approval|answer|reply|call|confirmation))|let me know how you(?:['’]d| would) like to proceed)[.!]?""",
)
private val readyAlert = Regex(
    """(?i)(?:(?:here(?:'s| is) (?:a|the|your) |i(?:'ve| have) (?:posted|shown|shared) (?:a|the|your) )(?:new )?|new )(?:(?:$SERVICES) )?(?:notification|alert|message|update)(?: above| below)?[.!]?""",
)

/** Use only for an adjacent, final, attachment-free assistant line with these cards actually drawn. */
fun replacesCommunicationText(text: String, rendered: List<CommunicationCard>): Boolean {
    if (rendered.isEmpty()) return false
    val previews = rendered.filter { it.prose && it.content.original == text }
    if (previews.isNotEmpty()) {
        val parsed = digestCards(previews.first().scope, previews.first().replyId, text)
        return parsed.map { it.id } == previews.map { it.id }
    }
    val line = text.trim()
    if (line.length !in 1..140 || line.contains("://") || line.any { it == '\n' || it == '\r' || it == '\u0060' }) return false
    return rendered.any { card ->
        !card.prose && when (card.kind) {
            CommunicationKind.DRAFT -> readyDraft.matches(line)
            CommunicationKind.ASK -> readyAsk.matches(line)
            CommunicationKind.ALERT -> readyAlert.matches(line)
        }
    }
}
