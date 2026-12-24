package com.hqbot.android.tilecreation

import com.hqbot.android.library.TileSize
import com.hqbot.android.library.fingerprint
import com.hqbot.android.library.json
import com.hqbot.android.library.jsonArray
import com.hqbot.android.library.strictObject
import com.hqbot.android.library.tileFormats
import com.hqbot.android.library.validBot
import org.json.JSONObject

/**
 * Device-local encrypted storage, supplied by the host. Keys are opaque and partitioned by account, Bot
 * and demo mode. Use authenticated encryption bound to the key. Retire this namespace on sign-out.
 *
 * read returns null only for a missing value. Throw on corruption or an inaccessible key. compareAndSet
 * compares the exact decrypted string and atomically, durably replaces it (null deletes it). A false return
 * means another writer won. Never acknowledge a pending write before it will survive process death.
 */
interface TileCreationStore {
    suspend fun read(key: String): String?
    suspend fun compareAndSet(key: String, expected: String?, replacement: String?): Boolean
}

internal const val REQUEST_LIFETIME = 24L * 60 * 60 * 1000
internal const val REVIEW_LIFETIME = 15L * 60 * 1000
private const val MAX_PENDING = 24
private const val MAX_JOURNAL = 196_608
private val uuid = Regex("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
private val hash = Regex("[a-f0-9]{64}")

internal fun creationScope(account: String, bot: String, demo: Boolean): String {
    ensureTile(account.isNotBlank() && validBot(bot), SCOPE_CHANGED)
    return fingerprint("tilecreation.v1", account, bot, demo.toString())
}

internal data class TileSession(val id: String, val stored: String, val profileKey: String) {
    override fun toString() = "TileSession"
}

internal data class TileWork(
    val scope: String,
    val id: String,
    val target: TileTarget,
    val at: Long,
    val session: TileSession,
    val promptKey: String,
    val intentKey: String,
    val before: SourceProof?,
    val admission: String? = null,
    val generation: Long? = null,
    val saving: List<String> = emptyList()
) {
    fun expired(now: Long) = at <= now - REQUEST_LIFETIME || at > now + 300_000L
    override fun toString() = "TileWork(${target.operation})"
}

private fun TileWork.encode(): JSONObject = json(
    "id" to id, "at" to at, "session" to session.id, "stored" to session.stored,
    "profileKey" to session.profileKey, "promptKey" to promptKey, "intentKey" to intentKey,
    "bot" to target.bot, "owner" to target.boardOwner, "operation" to target.operation.name,
    "page" to target.page, "pageKey" to target.pageKey, "size" to target.size.wire, "format" to target.format,
    "sourceKey" to target.sourceKey, "before" to before?.let {
        json("type" to it.type.name, "content" to it.content, "location" to it.location, "revision" to it.revision)
    },
    "admission" to admission, "generation" to generation, "saving" to jsonArray(saving)
)

internal fun JSONObject.integer(name: String): Long? = (opt(name) as? Number)?.let { n ->
    n.toLong().takeIf { it in 0..9_007_199_254_740_991L && it.toDouble() == n.toDouble() }
}

private fun JSONObject.requiredString(name: String): String =
    (opt(name) as? String)?.takeIf(::validReference) ?: throw TileProblem(STORE_ERROR)

private fun JSONObject.requiredHash(name: String) =
    requiredString(name).takeIf(hash::matches) ?: throw TileProblem(STORE_ERROR)

private fun JSONObject.decodeWork(scope: String, bot: String): TileWork {
    fun optional(key: String) = if (isNull(key)) null else requiredString(key)
    val operation = TileOperation.valueOf(requiredString("operation"))
    val target = TileTarget(operation, requiredString("bot"), requiredString("owner"), requiredString("page"),
        requiredHash("pageKey"), TileSize.from(requiredString("size")) ?: throw TileProblem(STORE_ERROR),
        requiredString("format"), optional("sourceKey"))
    val session = TileSession(requiredString("session"), requiredString("stored"), requiredHash("profileKey"))
    val source = if (isNull("before")) null else getJSONObject("before").let {
        SourceProof(TileFileType.valueOf(it.requiredString("type")), it.requiredHash("content"),
            it.requiredHash("location"), it.requiredHash("revision"))
    }
    val at = integer("at") ?: throw TileProblem(STORE_ERROR)
    val id = requiredString("id")
    val admission = optional("admission")
    val generation = if (isNull("generation")) null else integer("generation") ?: throw TileProblem(STORE_ERROR)
    val applying = getJSONArray("saving")
    ensureTile(applying.length() <= 12, STORE_ERROR)
    val saving = List(applying.length()) { i ->
        (applying.opt(i) as? String)?.takeIf(hash::matches) ?: throw TileProblem(STORE_ERROR)
    }
    ensureTile(uuid.matches(id) && at > 0 && target.bot == bot && validBot(target.boardOwner) &&
        validChat(session.id) && validChat(session.stored) && (generation == null || admission != null) &&
        (admission == null || validChat(admission)) && saving.distinct().size == saving.size &&
        (saving.isEmpty() || operation != TileOperation.Change) &&
        (saving.size <= 1 || target.format == "auto"), STORE_ERROR)
    if (operation == TileOperation.New) {
        ensureTile(target.format in tileFormats && target.sourceKey == null && source == null, STORE_ERROR)
    } else {
        ensureTile(target.format == "source" && target.sourceKey?.matches(hash) == true && source != null, STORE_ERROR)
    }
    return TileWork(scope, id, target, at, session, requiredHash("promptKey"), requiredHash("intentKey"),
        source, admission, generation, saving)
}

/** No prompt, path, body, draft, consent bit or recovered permission is serialized. */
internal class TileJournal(private val store: TileCreationStore, val scope: String, private val bot: String) {
    private val key = "hq.tilecreation.v1.$scope"

    private fun decode(raw: String?): List<TileWork> {
        if (raw == null) return emptyList()
        val envelope = strictObject(raw, MAX_JOURNAL)
        ensureTile(envelope.integer("v") == 1L && envelope.requiredHash("scope") == scope, STORE_ERROR)
        val array = envelope.optJSONArray("open") ?: throw TileProblem(STORE_ERROR)
        ensureTile(array.length() <= MAX_PENDING, STORE_ERROR)
        val rows = List(array.length()) { index -> array.getJSONObject(index).decodeWork(scope, bot) }
        ensureTile(rows.map { it.id }.distinct().size == rows.size &&
            rows.map { it.session.id }.distinct().size == rows.size &&
            rows.map { it.session.stored }.distinct().size == rows.size, STORE_ERROR)
        return rows
    }

    suspend fun list() = safeTileCall(STORE_ERROR) { decode(store.read(key)) }

    suspend fun check(item: TileWork) {
        ensureTile(item.scope == scope && item.target.bot == bot && item in list(), STALE)
    }

    suspend fun checkRoom(target: TileTarget, intentKey: String, before: SourceProof? = null) =
        checkRoom(target, intentKey, before, list())

    private fun checkRoom(target: TileTarget, intentKey: String, before: SourceProof?, entries: List<TileWork>) {
        ensureTile(entries.size < MAX_PENDING, "Dismiss a finished tile request to make room.")
        ensureTile(entries.none {
            it.intentKey == intentKey || target.sourceKey != null && target.sourceKey == it.target.sourceKey ||
                before != null && it.before?.location == before.location
        }, "This tile already has a request. Check Tile requests first.")
    }

    /** Fail on contention. Re-reading the list is an explicit action and can never cause another send or add. */
    suspend fun replace(old: TileWork?, next: TileWork?) = change(old, next, null)

    suspend fun rejected(proof: RejectedTileSave) =
        change(proof.work, proof.work.copy(saving = emptyList()), proof)

    private suspend fun change(old: TileWork?, next: TileWork?, rejection: RejectedTileSave?) = safeTileCall(STORE_ERROR) {
        val raw = store.read(key)
        val rows = decode(raw).toMutableList()
        if (old == null) {
            val item = next ?: throw TileProblem(STALE)
            checkRoom(item.target, item.intentKey, item.before, rows)
            ensureTile(item.admission == null && item.saving.isEmpty(), STALE)
            rows.add(0, item)
        } else {
            val index = rows.indexOf(old)
            ensureTile(index >= 0, STALE)
            if (next == null) rows.removeAt(index) else {
                ensureTile(next.copy(admission = old.admission, generation = old.generation, saving = old.saving) == old &&
                    (old.saving.isEmpty() || rejection?.work == old && next == old.copy(saving = emptyList())) &&
                    (old.admission == null || old.admission == next.admission) &&
                    (old.generation == null || old.generation == next.generation), STALE)
                rows[index] = next
            }
        }
        val value = if (rows.isEmpty()) null else json("v" to 1, "scope" to scope,
            "open" to jsonArray(rows.map { it.encode() })).toString()
        ensureTile(decode(value) == rows, STORE_ERROR)
        ensureTile(store.compareAndSet(key, raw, value), STALE)
    }
}
