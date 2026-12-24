package com.hqbot.android

import com.hqbot.android.linked.LinkedChoices
import org.json.JSONObject

/**
 * A linked Bot is owned by the source gateway. The current workspace stays open while
 * a separate coordinator uses the source's verified connection and profile.
 */
internal data class LinkedWorkspace(
    val destination: Account, val source: Account, val profile: String, val info: Boolean = false
) {
    init {
        require(destination.key != source.key && destination.engine != Engine.DEMO && source.engine != Engine.DEMO)
        require(source.key.isNotBlank() && destination.key.isNotBlank())
    }
    val refreshOnly get() = profile.isEmpty()
    fun matches(current: Account?, accounts: List<Account>): Boolean =
        destination == current && accounts.singleOrNull { it.key == source.key } == source
    fun bot(roster: List<Bot>, prefs: JSONObject): Bot? =
        roster.singleOrNull { it.key == profile }?.takeIf { !it.hidden && it.key !in hiddenBots(roster, prefs) }

    fun includes(thread: ThreadRef): Boolean {
        if (refreshOnly || thread.profile != profile) return false
        if (source.engine != Engine.OPENCLAW || thread.fresh) return true
        val parts = thread.sid.split(':', limit = 3)
        return parts.size == 3 && parts[0] == "agent" && parts[1] == profile && parts[2].isNotBlank()
    }
}

internal fun linkedDraftOwner(destination: String, source: String): String =
    "linked-" + digest(threadKey(destination, source))

/** Auth, profile preferences, read state and history belong to the source. Composer
 * contents, staged attachments and unresolved deliveries belong to this link alone. */
internal class LinkedStore(private val store: LocalStore, val link: LinkedWorkspace) : LocalStore {
    private val drafts = linkedDraftOwner(link.destination.key, link.source.key)
    @Volatile private var marked = false
    private fun path(key: String, writing: Boolean = false): String {
        val owner = key.substringBefore('/')
        require(owner == link.source.key)
        val local = key.substringAfter('/', "")
        return when (local.substringBefore('/')) {
            "draft", "draft-index", "attachment", "unconfirmed" -> {
                if (writing && !marked) {
                    store.write("$drafts/bound", obj("version" to 1))
                    marked = true
                }
                "$drafts/$local"
            }
            else -> key
        }
    }
    override fun read(key: String) = store.read(path(key))
    override fun write(key: String, data: JSONObject) = store.write(path(key, writing = true), data)
    override fun remove(key: String) = store.remove(path(key))
    override fun readBinary(key: String) = store.readBinary(path(key))
    override fun writeBinary(key: String, data: ByteArray) = store.writeBinary(path(key, writing = true), data)
    override fun removeHistory(account: String, legacy: Collection<String>) {
        check(account == link.source.key)
        store.removeHistory(account, legacy)
    }
    override fun removeAccount(account: String) = error("Leave the linked chat to remove an account.")
}

internal fun LocalStore.linkedRoster(source: Account): GatewaySection {
    val cached = read(source.key + "/roster") ?: JSONObject()
    val roster = cached.rows("bots").mapNotNull(Bot::parse)
    val threads = cached.rows("threads").mapNotNull { ThreadRef.parse(it) }
    val prefs = read(source.key + "/prefs") ?: JSONObject()
    return gatewaySection(source, Standby.CACHED, roster, threads, prefs)
}

internal fun LocalStore.forgetLinkedDrafts(removed: String, remaining: List<Account>) {
    for (other in remaining) {
        if (other.key == removed || other.engine == Engine.DEMO) continue
        val path = other.key + "/links"
        read(path)?.let { doc ->
            val links = LinkedChoices.read(doc)
            val changed = links.remove(removed)
            if (links != changed) write(path, changed.json())
        }
        for (pair in listOf(linkedDraftOwner(other.key, removed), linkedDraftOwner(removed, other.key))) {
            if (read("$pair/bound") != null) removeAccount(pair)
        }
    }
}

internal fun LocalStore.rebindLinkedBot(source: Account, destinations: List<Account>, old: String, next: String?) {
    for (destination in destinations) {
        if (destination.engine == Engine.DEMO || destination.key == source.key) continue
        val path = destination.key + "/links"
        val links = read(path)?.let(LinkedChoices::read) ?: continue
        val updated = links.rebind(destination, source, old, next)
        if (links != updated) write(path, updated.json())
    }
}

internal suspend fun linkedProfilesInUse(store: LocalStore, sources: List<Account>, owner: String): Set<String> =
    kotlinx.coroutines.withContext(storeDispatcher) {
        buildSet {
            for (other in sources) {
                if (other.key == owner || other.engine == Engine.DEMO) continue
                val link = linkedDraftOwner(other.key, owner)
                store.draftsInUse(link).mapNotNullTo(this) { it.threadOwner() }
                PendingSend.list(store.read("$link/unconfirmed")).forEach { add(it.thread.profile) }
            }
        }
    }
