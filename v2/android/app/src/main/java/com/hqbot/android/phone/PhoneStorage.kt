package com.hqbot.android.phone

import com.hqbot.android.calls.CallOwner
import com.hqbot.android.calls.OwnerQuestion
import com.hqbot.android.calls.PhonePlan
import org.json.JSONArray
import org.json.JSONObject

internal class PhoneAccount(val key: PhoneKey?, val tag: String, val setup: SavedPhone? = null) {
    fun configured(setup: SavedPhone) = PhoneAccount(key, tag, setup)

    fun rejectKeyIn(vararg values: String?) {
        val secret = key?.value ?: return
        phoneRequire(values.none { it?.contains(secret) == true }, "Keep the API key out of call details.")
    }
    override fun toString() = "PhoneAccount"
}

internal data class PhoneBook(
    val account: PhoneAccount? = null,
    val records: List<PhoneRecord> = emptyList(),
    // Persisted before any multi-step setup. A process death cannot silently use a half-applied route.
    val setupInterrupted: Boolean = false
) {
    override fun toString() = "PhoneBook"
    val active get() = records.firstOrNull { it.active }
    fun replace(row: PhoneRecord): PhoneBook {
        phoneRequire(records.any { it.id == row.id })
        return copy(records = records.map { if (it.id == row.id) row else it })
    }

    fun add(row: PhoneRecord): PhoneBook {
        phoneRequire(active == null && records.none { it.id == row.id }, "Finish the current call first.")
        return copy(records = (listOf(row) + records).take(MAX_CALLS))
    }
}

/** Only pass the encoded string directly to PhoneVault. There is no plaintext file fallback. */
internal object PhoneStorage {
    private const val VERSION = 1

    fun encode(accountId: String, book: PhoneBook): String {
        val account = book.account?.let {
            jsonOf("key" to checkNotNull(it.key).value, "tag" to it.tag, "setup" to it.setup?.let(::saveSetup))
        }
        val records = book.records.take(MAX_CALLS).map { row ->
            check(row.owner.account == accountId && !row.owner.demo)
            saveRecord(row)
        }
        return jsonOf("version" to VERSION, "account" to phoneHash(accountId), "service" to account,
            "interrupted" to book.setupInterrupted, "calls" to JSONArray(records)).toString()
    }

    fun decode(accountId: String, text: String?): PhoneBook {
        if (text == null) return PhoneBook()
        try {
            val json = JSONObject(text)
            check(json.getInt("version") == VERSION && json.word("account") == phoneHash(accountId))
            val account = if (json.isNull("service")) null else json.getJSONObject("service").let { item ->
                val key = PhoneKey.from(item.getString("key"))
                val setup = if (item.isNull("setup")) null else loadSetup(item.getJSONObject("setup"))
                PhoneAccount(key, phoneResource(item.getString("tag")), setup)
            }
            val records = json.getJSONArray("calls").objects().map { loadRecord(accountId, it) }
            check(records.size <= MAX_CALLS && records.distinctBy { it.id }.size == records.size &&
                records.count { it.active } <= 1)
            check(records.none { it.active && it.accountTag != account?.tag })
            return PhoneBook(account, records, json.getBoolean("interrupted"))
        } catch (_: Exception) {
            // No raw JSON parser exceptions. They can contain the encoded credential or private transcript.
            throw PhoneProblem(STORAGE_ERROR)
        }
    }

    private fun saveSetup(s: SavedPhone) = jsonOf(
        "number" to s.number, "from" to s.from, "app" to s.connection, "appName" to s.connectionName,
        "assistant" to s.assistant, "name" to s.assistantName, "for" to s.callingFor, "record" to s.recording,
        "questions" to s.questionHook?.url, "events" to s.eventFingerprint, "route" to s.route,
        "countries" to JSONArray(s.countries)
    )

    private fun loadSetup(j: JSONObject) = SavedPhone(
        number = phoneResource(j.getString("number")), from = j.getString("from"),
        connection = phoneResource(j.getString("app")), connectionName = j.getString("appName"),
        assistant = phoneResource(j.getString("assistant")), assistantName = j.getString("name"),
        callingFor = j.getString("for"), recording = j.getBoolean("record"),
        questionHook = if (j.isNull("questions")) null else PhoneHook.parse(j.getString("questions")),
        eventFingerprint = j.getString("events"), route = phoneResource(j.getString("route")),
        countries = j.getJSONArray("countries").words()
    ).also {
        check(phoneDestination(it.from) == it.from && it.eventFingerprint.length == 64 &&
            cleanPhoneWords(it.callingFor, 80))
    }

    private fun saveRecord(r: PhoneRecord): JSONObject {
        val plan = r.proposal.plan
        val q = r.asked?.let {
            jsonOf("id" to it.visible.id, "text" to it.visible.question, "choices" to JSONArray(it.visible.choices),
                "ids" to JSONArray(it.ids), "key" to it.key)
        }
        return jsonOf(
            "profile" to r.owner.profile, "root" to r.profileKey, "session" to r.owner.session,
            "id" to r.id, "tag" to r.accountTag, "to" to plan.to, "name" to plan.name,
            "purpose" to plan.purpose, "voicemail" to plan.voicemail, "greeting" to r.proposal.greeting,
            "self" to r.proposal.callingOwner, "from" to r.from, "assistant" to r.assistant,
            "recording" to r.recording, "questions" to r.questions, "opening" to r.opening,
            "cost" to r.cost, "created" to r.created, "phase" to r.phase.wire,
            "control" to r.receipt?.control, "leg" to r.receipt?.leg, "conversation" to r.conversation,
            "lines" to JSONArray(r.lines.recentLines().map {
                jsonOf("speaker" to it.speaker, "text" to it.words, "at" to it.time)
            }),
            "asked" to q, "answered" to JSONArray(r.answered.toList()), "unconfirmed" to r.unconfirmed,
            "guidance" to r.pendingGuidance, "hangup" to r.hangup, "pickedUp" to r.pickedUp,
            "seenAlive" to r.seenAlive,
            "machine" to r.machine, "human" to r.humanDetected, "assistantFailed" to r.assistantFailed,
            "assistantStopped" to r.assistantStopped,
            "ended" to r.ended, "duration" to r.duration, "detail" to r.detail, "summary" to r.summary,
            "settling" to r.settling, "draft" to r.draft.name
        )
    }

    private fun loadRecord(accountId: String, j: JSONObject): PhoneRecord {
        fun id(key: String): String? = if (j.isNull(key)) null else phoneResource(j.getString(key))
        val owner = CallOwner(accountId, j.getString("profile"), j.getString("session"), false)
        val plan = PhonePlan(j.getString("to"), j.getString("name"), j.getString("purpose"), j.getBoolean("voicemail"))
        val proposal = PhoneProposal(plan, j.getString("greeting"), j.getBoolean("self"))
        val receipt = id("control")?.let { DialReceipt(it, id("leg")) }
        val phase = PhonePhase.entries.single { it.wire == j.getString("phase") }
        val lines = j.getJSONArray("lines").objects().map {
            val speaker = it.getString("speaker")
            check(speaker in setOf("Assistant", "Recipient", "You", "Question"))
            val words = it.getString("text")
            check(words.length <= 4000)
            CallLine(speaker, words, if (it.isNull("at")) null else it.getLong("at"))
        }
        val question = j.optJSONObject("asked")?.let {
            Asked(OwnerQuestion(it.getString("id"), it.getString("text"), it.getJSONArray("choices").words()),
                it.getJSONArray("ids").words().map(::phoneResource), it.getString("key"))
        }
        val from = j.getString("from")
        check(owner.valid && j.getString("root").isNotBlank() && phoneDestination(from) == from &&
            proposal.validated(from, demo = false) == proposal && lines.size <= MAX_LINES &&
            lines.sumOf { it.words.length } <= MAX_TRANSCRIPT_CHARS)
        check(!phase.active || receipt != null || phase == PhonePhase.Dialing || phase == PhonePhase.Uncertain)
        val row = PhoneRecord(
            owner = owner, profileKey = j.getString("root"), id = phoneResource(j.getString("id")),
            accountTag = phoneResource(j.getString("tag")), proposal = proposal, from = from,
            assistant = j.getString("assistant"), recording = j.getBoolean("recording"),
            questions = j.getBoolean("questions"), opening = j.getString("opening"), cost = j.getString("cost"),
            created = j.getLong("created"), phase = phase, receipt = receipt, conversation = id("conversation"),
            lines = lines, asked = question, answered = j.getJSONArray("answered").words().toSet(),
            unconfirmed = j.getBoolean("unconfirmed"), pendingGuidance = id("guidance"), hangup = id("hangup"),
            seenAlive = j.optBoolean("seenAlive"), pickedUp = j.getBoolean("pickedUp"),
            machine = j.getBoolean("machine"),
            humanDetected = j.optBoolean("human"), assistantFailed = j.getBoolean("assistantFailed"),
            assistantStopped = j.optBoolean("assistantStopped"),
            ended = if (j.isNull("ended")) null else j.getLong("ended"),
            duration = if (j.isNull("duration")) null else j.getInt("duration"),
            detail = j.getString("detail"), summary = j.getString("summary"),
            settling = j.getBoolean("settling"), draft = DraftStatus.valueOf(j.getString("draft"))
        )
        // Never reinterpret an in-flight command as permission to send it after a restart.
        return if (row.phase == PhonePhase.Dialing && receipt == null) row.uncertain() else row
    }
}
