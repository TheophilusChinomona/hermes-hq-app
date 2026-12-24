package com.hqbot.android

import org.json.JSONObject

internal const val ACCOUNT_DETAIL = "gateway-account"
internal const val DEVICE_PERSON = "devicePerson"

/** The identity shown under a gateway comes from its verified sign-in. IDs from PKCE,
 * SSH usernames and pairing identifiers aren't names and mustn't become display labels. */
internal fun signedInLabel(engine: Engine, login: JSONObject): String = when {
    engine == Engine.DEMO -> "Sam · Sample account"
    engine == Engine.OPENCLAW -> "OpenClaw"
    login.text("provider") == "nous" -> "Nous account"
    login.text("provider") == "loopback" || login.has("ssh") && !login.has("cookies") -> "SSH connection"
    login.has("cookies") -> gatewayLabel(login.text("loginName")) ?: "Password account"
    else -> "Gateway account"
}

internal val Account.accountLabel get() = gatewayLabel(signIn).orEmpty().ifBlank {
    if (base.startsWith("ssh://")) "SSH connection" else signedInLabel(engine, JSONObject())
}

internal val Account.displayAddress get() = when {
    base.startsWith("ssh://") -> "SSH · " + base.substringAfterLast('@').substringBefore('/')
    engine == Engine.DEMO -> "Sample workspace on this device"
    else -> base
}

internal data class DevicePerson(val name: String = "", val photo: String = "") {
    val empty get() = name.isEmpty() && photo.isEmpty()
    fun json(): JSONObject? = if (empty) null else obj("name" to name, "photo" to photo)
    override fun toString() = "DevicePerson"

    companion object {
        fun parse(prefs: JSONObject): DevicePerson {
            val raw = prefs.child(DEVICE_PERSON)
            return DevicePerson(gatewayLabel(raw.text("name")).orEmpty(),
                raw.text("photo").takeIf { it.portraitData() }.orEmpty())
        }
    }
}

/** This matches forget()'s ordered, local account list. Recheck immediately before
 * deletion so a changed next account or a new draft requires a new review. */
internal data class RemovalReview(
    val target: Account, val active: Account?, val next: Account?,
    val drafts: Int, val pending: Int, val recordings: Int,
) {
    val current get() = target == active
    val action get() = if (current) "Sign out" else "Remove gateway"
    val title get() = (if (current) "Sign out of " else "Remove ") + target.name + "?"
    val detail get() = buildString {
        append(target.accountLabel).append(" · ").append(target.displayAddress)
        append("\n\nThis removes the sign-in, drafts, attachments and saved chat history from this device, including drafts in linked chats for this gateway. ")
        append("Bots and chats stay on the gateway.")
        val counted = listOfNotNull(
            count(drafts, "draft", "drafts"),
            count(pending, "message with unconfirmed delivery", "messages with unconfirmed delivery"),
            count(recordings, "audio attachment", "audio attachments")
        )
        if (counted.isNotEmpty()) append("\n\nYou’ll lose ").append(counted.joinToString(", ")).append(".")
        append("\n\n")
        when {
            next == null -> append("You’ll return to sign-in.")
            current -> append("HQ will switch to ").append(next.name).append(" · ").append(next.accountLabel).append(".")
            else -> append("You’ll stay on ").append(next.name).append(" · ").append(next.accountLabel).append(".")
        }
    }
    private fun count(n: Int, one: String, many: String) =
        if (n > 0) n.toString() + " " + if (n == 1) one else many else null
}

internal fun removalReview(
    target: Account, active: Account?, all: List<Account>, drafts: Collection<Draft>, pending: Collection<PendingSend>
): RemovalReview? {
    if (target.engine == Engine.DEMO || target !in all) return null
    val leaving = target == active
    val next = if (leaving) all.firstOrNull { it.key != target.key } else active
    val confirmations = if (leaving) pending.map { it.draft } else emptyList()
    val local = if (leaving) drafts.filterNot { it.empty || it.uncertain } else emptyList()
    val recordings = (local + confirmations).flatMap { it.files }.filter { it.mime.startsWith("audio/") }.distinctBy { it.id }
    return RemovalReview(target, active, next, local.size, confirmations.size, recordings.size)
}

internal fun HqModel.removalReview(target: Account): RemovalReview? =
    removalReview(target, account, accounts, drafts.values, unconfirmed.values)
