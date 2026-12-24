package com.hqbot.android.communications

import org.json.JSONArray
import org.json.JSONObject

internal val alertTools = setOf(
    "notify_message", "slack_notification", "notification_card", "alert_card", "notify_alert",
    "show_notification", "email_notification", "calendar_alert", "event_notification",
    "github_notification", "incident_alert",
)
internal val alertDirectives = alertTools + setOf(
    "alert", "notification", "message_alert", "slack_alert", "email_alert", "event_alert", "github_alert",
)

fun isCommunicationTool(name: String): Boolean =
    name == "draft_message" || name == "ask_to_act" || name in alertTools

private const val UNCLEAR = "Ask the Bot for a new card with a clear destination."
internal const val VIEW_ONLY = "For reference only."

internal fun wireId(prefix: String, vararg fields: String): String =
    prefix + "-" + sha256(fields.joinToString("\n") { it.trim() }).take(8)

internal fun parseCommunication(
    scope: CommunicationScope, replyId: String, source: String, name: String, args: JSONObject,
    locked: Boolean = false, original: String = "", plugin: Boolean = false,
): CommunicationCard {
    require(scope.valid() && replyId.safeId() && source.safeId())
    require(if (plugin) name in alertDirectives else isCommunicationTool(name))
    val projection = canonical(args)
    val limit = if (name in alertDirectives) MAX_ALERT_BYTES else MAX_ARGUMENT_BYTES
    require(projection.toByteArray().size <= limit)
    require(scope.accepts(args) && !args.withheld() && !args.has("display_content"))
    val restriction = if (locked || args.locked()) VIEW_ONLY else null
    val revision = sha256(name + "\n" + projection + "\n" + original)
    val expires = args.expiry()
    val app = args.header("app")
    return when (name) {
        "draft_message" -> {
            val body = args.words("body")
            require(app.isNotEmpty() && body.isNotEmpty())
            val target = destination(args, app)
            val content = CardContent(
                service = target.name, title = target.name + " draft", body = body, thread = args.threadLines(),
            )
            val choices = listOf(
                CommunicationChoice(CommunicationAction.SEND, "Edit draft", "send", "Message", body),
                CommunicationChoice(CommunicationAction.DECLINE, "Don’t send", "skip"),
            )
            CommunicationCard(scope, replyId, source, CommunicationKind.DRAFT,
                wireId("d", app, target.to, target.subject, body), revision, content, target,
                choices, expires, restriction ?: UNCLEAR.takeIf { target.to.isBlank() })
        }
        "ask_to_act" -> {
            val question = args.words("question", max = 4000)
            require(question.isNotEmpty())
            val sender = args.header("from")
            val quote = args.words("quote")
            val given = args.items("choices").map {
                require(it is String && it.length <= 512)
                it.header()
            }
            val labels = given.filter(String::isNotEmpty).distinct().take(3)
                .takeIf { it.size >= 2 } ?: listOf("Yes", "No")
            val prepared = args.items("replies").map {
                require(it is String && it.safePublic() && it.length <= MAX_WORDS * 2)
                it.trim().also { value -> require(value.isEmpty() || value.validEntry()) }
            }
            if (prepared.isNotEmpty()) {
                require(prepared.size == labels.size && (given.isEmpty() || labels == given))
            }
            val target = if (prepared.any { it.isNotEmpty() }) {
                val address = args.item("reply_to") as? JSONObject ?: error("Missing reply destination")
                require(!address.locked() && !address.withheld() && scope.accepts(address))
                destination(address, address.header("app").ifEmpty { app })
            } else null
            val recommended = when (val value = args.item("recommended")) {
                is Int -> value
                is Long -> value.takeIf { it in 0L..2L }?.toInt()
                true -> 0
                is String -> labels.indexOfFirst { bareChoice(it).equals(bareChoice(value), true) }
                else -> labels.indexOfFirst { it != bareChoice(it) }
            }
            val options = labels.mapIndexed { index, label ->
                val reply = prepared.getOrNull(index).orEmpty()
                val number = (index + 1).toString()
                if (reply.isEmpty()) CommunicationChoice(
                    CommunicationAction.CHOICE, label, number, recommended = index == recommended,
                ) else CommunicationChoice(
                    CommunicationAction.PREPARED_REPLY, label, "$number send", "Prepared reply", reply,
                    recommended = index == recommended,
                )
            } + CommunicationChoice(CommunicationAction.OTHER, "Something else…", "other", "Your answer")
            val content = CardContent(
                service = app, title = question, from = sender, place = args.header("where"),
                whenText = args.words("when", max = 128), body = quote, note = args.words("then", max = 4000),
                why = args.words("why", max = 512), attachments = args.attachments(), link = args.sourceLink(),
            )
            CommunicationCard(scope, replyId, source, CommunicationKind.ASK,
                wireId("a", question, sender, quote, *labels.toTypedArray()), revision, content, target,
                options, expires, restriction ?: UNCLEAR.takeIf { target != null && (target.app.isEmpty() || target.to.isEmpty()) })
        }
        else -> {
            val content = args.alertContent(name, original)
            val target = args.alertDestination(content)
            val action = args.alertChoice(name, content)
            val id = wireId("n", app, args.header("from"), args.header("where"), content.body.ifEmpty { content.title })
            val reason = when {
                restriction != null -> restriction
                action == null -> VIEW_ONLY
                target == null -> UNCLEAR
                else -> null
            }
            CommunicationCard(scope, replyId, source, CommunicationKind.ALERT, id, revision, content, target,
                listOfNotNull(action), expires, reason)
        }
    }
}

private val recommendedSuffix = Regex("""(?i)\s*\(recommended\)\s*$""")
internal fun bareChoice(label: String) = label.replace(recommendedSuffix, "").trim().ifEmpty { label }

private fun destination(args: JSONObject, app: String): Destination {
    require(listOf("recipient", "recipients", "replyTo", "to_list", "blind_copy", "cc_list", "bcc_list",
        "reply_to", "sender", "account", "via", "workspace", "thread_ts")
        .none { args.item(it) != null })
    return Destination(
        app, args.header("to"), args.header("from"), args.people("cc"), args.people("bcc"),
        args.header("subject"), args.header("thread_ref", "thread_id"),
    )
}

private fun JSONObject.people(key: String): String {
    val raw = item(key) ?: return ""
    val values = if (raw is JSONArray) items(key) else listOf(raw)
    return values.flatMap {
        require(it is String && it.safePublic())
        it.split('\r', '\n', '\u2028', '\u2029')
    }.map {
        val line = it.header().trim(' ', ',', ';')
        require(!Regex("(?i)^(?:cc|bcc|to|from|subject|thread)\\s*:").containsMatchIn(line))
        line
    }.filter { it.isNotEmpty() }.joinToString(", ").also { require(it.length <= 4096) }
}

internal fun JSONObject.items(key: String): List<Any?> {
    val array = item(key) ?: return emptyList()
    require(array is JSONArray && array.length() <= 1024)
    return List(array.length()) { array.opt(it) }
}

private fun JSONObject.threadLines(): List<ThreadLine> = items("thread").takeLast(30).mapNotNull {
    when (it) {
        is String -> {
            require(it.safePublic() && it.length <= MAX_WORDS)
            if (it.isBlank()) null else ThreadLine("", "", it.trim())
        }
        is JSONObject -> {
            require(it.visible())
            val body = it.words("text", "body", "message", "content")
            if (body.isEmpty()) null else ThreadLine(it.words("from", "sender", "author", "name", max = 512),
                it.words("when", "time", "date", "sent", max = 128), body)
        }
        else -> null
    }
}

internal fun joined(vararg parts: String): String = parts.filter { it.isNotEmpty() }.joinToString(" · ")

private fun JSONObject.attachments(): List<String> = items("attachments").take(4).mapNotNull {
    when (it) {
        is String -> it.header().takeIf { name -> name.length in 1..512 }
        is JSONObject -> {
            require(it.visible())
            val name = it.words("name", "title", "filename", max = 512)
            if (name.isEmpty()) null else joined(name, it.words("note", "size", "type", "detail", max = 512))
        }
        else -> null
    }
}

private fun JSONObject.sourceLink(): CommunicationLink? {
    val link = item("link")
    val raw = when (link) {
        is JSONObject -> link.opt("url") as? String
        is String -> link
        else -> (item("url") ?: item("permalink") ?: item("join_url")) as? String
    }
    return raw?.let(::communicationLink)
}

private fun JSONObject.alertContent(name: String, original: String): CardContent {
    val app = header("app").ifEmpty { words("platform", "source", "service", "provider", max = 128).header() }
        .ifEmpty {
            when (name) {
                "slack_notification", "slack_alert" -> "Slack"
                "email_notification", "email_alert" -> "Email"
                "calendar_alert", "event_notification", "event_alert" -> "Calendar"
                "github_notification", "github_alert" -> "GitHub"
                "incident_alert" -> "Incident"
                else -> "Notification"
            }
        }
    val body = words("body", "preview", "message_preview", "actual_message", "quote", "excerpt", "snippet",
        "message", "text", "content", "description")
    val title = words("title", "subject", "headline", "event", "summary", max = 1024)
    val note = words("note", "bot_note", "bot_message", "bot_comment", "commentary", "context", "reason",
        "bot_summary", "assistant_note", "notes").takeUnless { it == body }.orEmpty()
    require(body.isNotEmpty() || title.isNotEmpty() || note.isNotEmpty())
    val facts = alertFacts()
    val reactions = items("reactions").take(6).mapNotNull {
        when (it) {
            is String -> it.header().takeIf { value -> value.length in 1..48 }
            is JSONObject -> {
                require(it.visible())
                val emoji = it.words("emoji", "name", "icon", max = 32)
                val count = (it.item("count") as? Number)?.toInt()
                if (emoji.isBlank()) null else if (count != null && count > 0) "$emoji $count" else emoji
            }
            else -> null
        }
    }
    return CardContent(
        service = app, title = title, body = body, note = note,
        from = words("from", "sender", "author", "user", "person", "organizer", "caller", "customer", max = 512).header(),
        place = words("where", "channel", "place", "room", "conversation", "repo", "repository", "location", max = 512).header(),
        workspace = words("workspace", "team", "server", "org", "organization", "account", max = 256).header(),
        whenText = words("when", "time", "date", "sent", max = 128),
        severity = words("severity", "level", "priority", max = 80).ifEmpty {
            when {
                flag("critical") == true -> "Critical"
                flag("urgent") == true -> "Urgent"
                else -> ""
            }
        },
        badge = words("badge", "kind", "tag", "event_type", "status_badge", max = 80),
        facts = facts, attachments = attachments(), reactions = reactions,
        thread = threadLines(), link = sourceLink(),
        original = original.ifEmpty { words("actual_message", "body", "message", "text").ifEmpty { body } },
    )
}

private fun JSONObject.alertFacts(): List<String> {
    val facts = linkedSetOf<String>()
    fun fact(label: String, raw: Any?) {
        if (facts.size >= 4 || label.length > 100) return
        val value = when (raw) {
            is String -> raw.trim()
            is Number -> raw.toString()
            else -> return
        }
        if (value.length !in 1..512 || !"$label: $value".safePublic()) return
        facts.add(joined(label.replace('_', ' ').replaceFirstChar { it.uppercase() }, value))
    }
    when (val meta = item("meta") ?: item("fields") ?: item("details") ?: item("facts")) {
        is JSONArray -> for (i in 0 until minOf(32, meta.length())) {
            if (facts.size >= 4) break
            when (val field = meta.opt(i)) {
                is String -> fact("", field)
                is JSONObject -> if (field.visible()) {
                    fact(field.words("label", "key", "name", max = 100), field.item("value") ?: field.item("text"))
                }
            }
        }
        is JSONObject -> if (meta.visible()) for (key in meta.keys().asSequence().sorted()) fact(key, meta.item(key))
    }
    for (key in listOf("status", "priority", "branch", "environment", "amount", "due", "duration", "assignee")) {
        fact(key, item(key))
    }
    return facts.toList()
}

private fun JSONObject.alertDestination(content: CardContent): Destination? {
    val target = item("reply_to")?.let { require(it is JSONObject); it } ?: JSONObject()
    if (target.locked() || target.withheld() || listOf("cc", "bcc", "recipients", "to_list", "blind_copy").any {
            target.item(it) != null || item(it) != null
        } || item("to") != null || item("replyTo") != null) return null
    val app = target.header("app").ifEmpty { content.service }
    val to = target.header("to", "recipient", "user")
    val where = target.header("where", "channel", "place")
    val recipient = when {
        to.isNotEmpty() && where.isNotEmpty() && !where.equals(to, true) && where.lowercase() !in setOf("dm", "direct message") -> "$to in $where"
        to.isNotEmpty() -> to
        where.isNotEmpty() -> where
        else -> header("where", "channel", "place", "room", "conversation", "repo", "repository")
    }
    if (app.lowercase() in setOf("", "alert", "notification") ||
        recipient.lowercase() in setOf("", "dm", "direct message")) return null
    val account = target.header("from", "account").ifEmpty { header("account").ifEmpty { header("workspace") } }
    val thread = target.header("thread_ref", "thread_id", "thread_ts", "thread")
    val source = header("thread_ref", "thread_id", "thread_ts")
    if (thread.isNotEmpty() && source.isNotEmpty() && thread != source) return null
    if (content.thread.isNotEmpty() && thread.isEmpty() && source.isEmpty()) return null
    return Destination(app, recipient, account, thread = thread.ifEmpty { source })
}

private fun JSONObject.alertChoice(name: String, content: CardContent): CommunicationChoice? {
    val raw = item("action")
    val action = when (raw) {
        null -> header("action_kind")
        is String -> raw.header()
        is JSONObject -> {
            if (raw.locked() || raw.withheld()) return null
            raw.header("kind", "type").ifBlank { return null }
        }
        else -> return null
    }
    if (has("action_kind") && action != header("action_kind")) return null
    val label = header("action_label")
    val verb = when {
        action.isNotEmpty() -> action
        label.isNotEmpty() -> "action"
        name in setOf("incident_alert", "event_notification", "event_alert", "calendar_alert") ||
            content.service.lowercase() in setOf("calendar", "google calendar", "incident", "sentry", "pagerduty") ||
            content.badge.lowercase() in setOf("ci failed", "deploy failed", "incident", "outage", "error") ||
            header("category").lowercase() in setOf("calendar", "ops", "incident", "commerce") -> return null
        else -> "reply"
    }
    val (kind, title) = when (verb) {
        "reply" -> CommunicationAction.REPLY to "Reply"
        "respond" -> CommunicationAction.RESPOND to "Respond"
        "investigate" -> CommunicationAction.INVESTIGATE to "Investigate"
        "follow_up" -> CommunicationAction.FOLLOW_UP to "Follow up"
        "action" -> CommunicationAction.CUSTOM to label.takeIf { it.length in 1..40 }.orEmpty()
        else -> return null
    }
    if (title.isEmpty() || content.body.isEmpty() && content.title.isEmpty()) return null
    val reply = kind == CommunicationAction.REPLY
    val initial = if (reply) words("suggested_reply", "draft", "reply") else ""
    return CommunicationChoice(kind, title, verb, if (reply) "Your reply" else "Instructions", initial)
}
