package com.hqbot.android

import com.hqbot.android.memorecorder.MemoRelease

internal const val SEND_MEMO_ON_RELEASE = "sendMemoOnRelease"
internal const val SEND_MEMO_TITLE = "Send Memo on Release"

internal fun Draft.bareForMemo() = empty && !uncertain && recording == null && phoneReceipts.isEmpty() &&
    mode == null && !voice && seed.isEmpty()

internal fun Draft.justRecorded(): Boolean {
    val file = files.singleOrNull() ?: return false
    val memo = recording ?: return false
    return memo.matches(file) && memo.words.isEmpty() && copy(files = emptyList(), recording = null).bareForMemo()
}

/** One opt-in, one continuous press and one unchanged foreground conversation.
 * Save locally first. Nothing queues a release for a future connection. */
internal fun HqModel.memoReleaseTarget(): MemoRelease? {
    if (prefs.opt(SEND_MEMO_ON_RELEASE) != true || origin != null) return null
    val source = api ?: return null
    if (source !is DemoGateway && source !is HermesGateway) return null
    val original = chat ?: return null
    val key = original.thread.key
    val target = bot ?: return null
    val before = drafts[key]
    if (before?.bareForMemo() == false) return null
    fun current(ownInput: String? = null): Boolean {
        val active = chat ?: return false
        val ref = selected ?: return false
        return focused && nav.page == "conversation" && !switching && !credentialsForm &&
            api === source && currentGateway(source) && !source.readOnly && !readOnly && !changing &&
            prefs.opt(SEND_MEMO_ON_RELEASE) == true && bot == target && target.key == source.profile &&
            ref.key == key && ref.profile == target.key && !ref.fresh && ref.supportsVoice(target) &&
            active.sameRealtimeTurn(original) && !active.voiceBlocked(target) && active.questions.isEmpty() &&
            !active.running && active.rows.none { it.partial } && activeQuestion == null &&
            share == null && pendingPicker == null && pendingExit == null && !dictating &&
            loading[key] != true && key !in deletingKeys && threadLinks().none { it.key == key } &&
            unconfirmed.values.none { it.thread.key == key && it.id != ownInput }
    }
    fun idle() = current() && key !in transfers && sending[key] != true
    fun ready() = idle() && drafts[key] == before
    if (!ready()) return null
    return MemoRelease(styled(target).name, ::ready) send@{ bytes, mime ->
        val recording = activeMemo ?: return@send false
        if (!ready() || !ownsMemo(recording) || !addMemo(recording, bytes, mime)) return@send false
        val saved = drafts[key]
        if (saved != null && saved.justRecorded() && idle() && ownsMemo(recording) &&
            (before == null || saved.input == before.input)) {
            sendHeldMemo {
                current(saved.input) && drafts[key]?.copy(uncertain = false) == saved
            }
        }
        // The local take is already in the draft, even if delivery became unavailable.
        true
    }
}
