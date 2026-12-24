package com.hqbot.android.groups

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

internal data class MemberSession(
    val profile: String, val binding: String, val stored: String, val thread: String,
    val title: String, val anchor: String = "", val baseline: Int = 0,
)

internal data class MemberTurn(
    val id: String, val identity: String, val member: String, val binding: String,
    val thread: String, val stored: String, val before: Int, val signature: String,
    val anchor: String, val generation: Long? = null, val stopped: Boolean = false,
)

internal data class RoundPlan(
    val identity: String, val thread: String, val entry: String, val queue: List<String>,
    val round: Int = 0, val posted: Int = 0, val spoke: Int = 0,
)

internal data class RoomBook(
    val draft: Draft = Draft(), val outbox: Delivery? = null,
    val pinned: Long = 0, val hidden: Boolean = false, val unread: Boolean = false,
    val section: String = "", val lastRead: Long? = null, val holds: Set<String> = emptySet(),
    val holdThread: String = "", val history: List<GroupEntry> = emptyList(),
    val sessions: Map<String, MemberSession> = emptyMap(), val waiting: MemberTurn? = null,
    val plan: RoundPlan? = null, val activity: List<GroupActivity> = emptyList(),
    val createId: String = "", val createIntent: String = "", val mutedUntil: Long = 0,
    val hostedPhoto: String? = null,
) {
    // Gateway rooms keep their photo in the account's encrypted journal. Never
    // include it in a roster payload or a comparison with a gateway revision.
    fun forDisplay(room: GroupRoom) = if (room.hosted) room.copy(picture = hostedPhoto) else room

    fun withHostedPhoto(value: String?): RoomBook {
        requireGroup(value == null || value.roomPicture(), "Choose a smaller group photo.")
        return copy(hostedPhoto = value)
    }

    fun note(text: String, member: String = "", thread: String = "") =
        copy(activity = (activity + GroupActivity(System.currentTimeMillis(), text, member, thread)).takeLast(50))

    fun stored() = json(
        "version" to 1, "hostedPhoto" to hostedPhoto,
        "draft" to json("text" to draft.text, "reply" to draft.reply, "thread" to draft.thread, "audio" to draft.memo?.stored()),
        "outbox" to outbox?.let { d ->
            json("key" to d.key, "identity" to d.identity, "id" to d.id, "text" to d.text,
                "thread" to d.thread, "reply" to d.reply, "revision" to d.revision)
        },
        "pinned" to pinned, "hidden" to hidden, "unread" to unread, "section" to section, "lastRead" to lastRead,
        "holds" to holds, "holdThread" to holdThread, "history" to history.retained().map { it.toMirror() },
        "sessions" to sessions.values.map {
            json("profile" to it.profile, "binding" to it.binding, "stored" to it.stored,
                "thread" to it.thread, "title" to it.title, "anchor" to it.anchor, "baseline" to it.baseline)
        },
        "waiting" to waiting?.let {
            json("id" to it.id, "identity" to it.identity, "member" to it.member, "binding" to it.binding,
                "thread" to it.thread, "stored" to it.stored, "before" to it.before, "signature" to it.signature,
                "anchor" to it.anchor, "generation" to it.generation, "stopped" to it.stopped)
        },
        "plan" to plan?.let {
            json("identity" to it.identity, "thread" to it.thread, "entry" to it.entry, "queue" to it.queue,
                "round" to it.round, "posted" to it.posted, "spoke" to it.spoke)
        },
        "activity" to activity.takeLast(50).map {
            json("at" to it.at, "text" to it.text, "member" to it.member, "thread" to it.thread)
        },
        "createId" to createId, "createIntent" to createIntent, "mutedUntil" to mutedUntil,
    )

    companion object {
        fun read(raw: JSONObject): RoomBook {
            requireGroup(raw.count("version") == 1L, "Update HQ to open the drafts saved on this device.")
            val draft = raw.obj("draft")
            return RoomBook(
                draft = Draft(draft.str("text"), draft.str("reply"), draft.str("thread"),
                    draft.optJSONObject("audio")?.let(RoomMemo::read)),
                outbox = raw.optJSONObject("outbox")?.let {
                    Delivery(it.str("key"), it.str("identity"), it.str("id"), it.str("text"),
                        it.str("thread"), it.str("reply"), it.count("revision"))
                },
                pinned = raw.count("pinned") ?: 0L, hidden = raw.flag("hidden"), unread = raw.flag("unread"),
                section = raw.str("section"), lastRead = raw.count("lastRead"), holds = raw.strings("holds").toSet(),
                holdThread = raw.str("holdThread"), history = raw.rows("history").mapNotNull(::mirrorEntry).retained(),
                sessions = raw.rows("sessions").map {
                    MemberSession(it.str("profile"), it.str("binding"), it.str("stored"), it.str("thread"),
                        it.str("title"), it.str("anchor"), it.optInt("baseline", 0))
                }.associateBy { sessionKey(it.thread, it.profile) },
                waiting = raw.optJSONObject("waiting")?.let {
                    MemberTurn(it.str("id"), it.str("identity"), it.str("member"), it.str("binding"), it.str("thread"),
                        it.str("stored"), it.getInt("before"), it.str("signature"), it.str("anchor"),
                        it.count("generation"), it.flag("stopped"))
                },
                plan = raw.optJSONObject("plan")?.let {
                    RoundPlan(it.str("identity"), it.str("thread"), it.str("entry"), it.strings("queue"),
                        it.getInt("round"), it.getInt("posted"), it.getInt("spoke"))
                },
                activity = raw.rows("activity").map {
                    GroupActivity(it.optLong("at"), it.str("text"), it.str("member"), it.str("thread"))
                }.takeLast(50),
                createId = raw.str("createId"), createIntent = raw.str("createIntent"),
                mutedUntil = raw.count("mutedUntil") ?: 0L,
                hostedPhoto = raw.str("hostedPhoto").takeIf { it.roomPicture() },
            )
        }
    }
}

internal fun sessionKey(thread: String, profile: String) = digest(thread, profile)

internal interface GroupStorage {
    suspend fun read(id: String): RoomBook?
    suspend fun write(id: String, value: RoomBook)
}

internal class MemoryGroups : GroupStorage {
    private val records = mutableMapOf<String, RoomBook>()
    override suspend fun read(id: String) = synchronized(records) { records[id] }
    override suspend fun write(id: String, value: RoomBook) {
        synchronized(records) { records[id] = value }
    }
}

/** One per open account and room. Draft edits, read marks and receipts share a lock.
 * Persist a receipt boundary before dispatch. A failed write therefore prevents submission. */
internal class GroupJournal(
    private val storage: GroupStorage, private val id: String,
    private val changed: (RoomBook) -> Unit = {},
) {
    private val lock = Mutex()
    private var loaded = false
    var value = RoomBook()
        private set
    suspend fun open(): RoomBook = lock.withLock {
        if (!loaded) {
            value = storage.read(id) ?: RoomBook()
            loaded = true
            changed(value)
        }
        value
    }

    suspend fun update(edit: (RoomBook) -> RoomBook): RoomBook = lock.withLock {
        requireGroup(loaded, "Wait for the group draft to load.")
        val next = edit(value)
        if (next != value) {
            storage.write(id, next)
            value = next
            changed(value)
        }
        value
    }

    suspend fun markPending(delivery: Delivery) = update {
        requireGroup(it.outbox == null || it.outbox == delivery, "Check the previous delivery first.")
        it.copy(outbox = delivery)
    }

    suspend fun accepted(delivery: Delivery) = update {
        requireGroup(it.outbox == delivery || it.outbox == null, CHANGED)
        val same = it.draft.matches(delivery)
        it.copy(outbox = null, draft = if (same) Draft() else it.draft)
    }
}
