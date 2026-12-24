package com.hqbot.android.dictation

import org.json.JSONObject

internal const val WORD_LIMIT = 40_000
internal const val TEST_SECONDS = 8

/** Device IDs are ephemeral. No route, audio destination, permission or words survive dismissal. */
internal data class DictationPreferences(val liveWords: Boolean = false) {
    fun encode(): String = JSONObject().put("liveWords", liveWords).toString()

    companion object {
        fun read(value: String): DictationPreferences {
            if (value.length !in 2..1024) return DictationPreferences()
            return DictationPreferences(runCatching { JSONObject(value).opt("liveWords") == true }.getOrDefault(false))
        }
    }
}

internal enum class DictationInput {
    Device, Android, Hermes, Test;

    val recognizes get() = this == Device || this == Android
}

internal enum class DictationPhase {
    Ready, Starting, Listening, Finishing, Clip, Transcribing, Partial, Review, Inserting, Stale, Closed
}

internal enum class DictationNote(val title: String, val detail: String) {
    Denied("Microphone access is off", "Allow microphone access in the app’s Android permissions, then try again."),
    ServiceAccess("Speech service needs permission", "Check microphone access for Android’s speech service or choose another source."),
    Muted("Microphone is muted", "Turn on microphone access in Android’s privacy controls or unmute your headset."),
    Busy("Microphone is busy", "Finish any call or recording in another app, then try again."),
    Changed("Microphone changed", "Check the connection and choose an available input before trying again."),
    Routing("Input couldn’t be selected", "Android couldn’t confirm that microphone. Try Android default or reconnect the device."),
    MissingLocal("On-device recognition is unavailable", "Check for an offline speech model in Android settings or choose another source."),
    MissingService("No speech service found", "Enable a speech recognition service in Android settings, then check again."),
    Language("Speech language unavailable", "Install your device language’s speech model in Android settings or choose another source."),
    Network("Speech service is offline", "Try on-device recognition if available, or keep typing in your chat."),
    Provider("Hermes couldn’t transcribe", "Check Speech to Text for this Bot or try a new take on this device."),
    Disconnected("Hermes is unavailable", "Check the connection to this Bot or try a new take on this device."),
    Interrupted("Dictation stopped", "Another app or a call interrupted the microphone. Try again when you’re ready."),
    Background("Dictation stopped", "The microphone is off. Start a new take when you return."),
    Timeout("No response from speech recognition", "Check your speech service or try a shorter phrase."),
    NoWords("No speech detected", "Move closer to the microphone or test the input before trying again."),
    TooLong("Too much text", "Insert the words you already reviewed or try a shorter phrase."),
    Failure("Speech recognition stopped", "Check Android’s speech settings or try a different source."),
    Sound("Sound detected", "The microphone test finished. No audio was kept."),
    Quiet("No sound detected", "Check your input and microphone privacy controls, then test again."),
    Settings("Couldn’t open settings", "Open Android settings and look for this app under Apps, then Permissions."),
    Stale("The draft changed", "The words weren’t inserted. Copy them here and return to the original chat.")
}

internal data class DictationSupport(
    val device: Boolean,
    val android: Boolean,
    val hermes: Boolean,
    val permission: Boolean,
    val muted: Boolean = false
) {
    fun available(input: DictationInput): Boolean = when (input) {
        DictationInput.Device -> device
        DictationInput.Android -> android
        DictationInput.Hermes -> hermes
        DictationInput.Test -> true
    }

    fun problem(input: DictationInput): DictationNote? = when {
        input == DictationInput.Device && !device -> DictationNote.MissingLocal
        input == DictationInput.Android && !android -> DictationNote.MissingService
        input == DictationInput.Hermes && !hermes -> DictationNote.Disconnected
        !permission -> DictationNote.Denied
        muted -> DictationNote.Muted
        else -> null
    }
}

/** Only the new words belong to this surface. The chat owns spacing at the cursor, files and draft identity. */
internal data class DictationState(
    val id: Long = 0L,
    val phase: DictationPhase = DictationPhase.Ready,
    val input: DictationInput = DictationInput.Device,
    val liveWords: Boolean = false,
    val words: String? = null,
    val preview: String = "",
    val note: DictationNote? = null
) {
    val capturing get() = phase == DictationPhase.Starting || phase == DictationPhase.Listening ||
        phase == DictationPhase.Finishing
    val active get() = capturing || phase == DictationPhase.Clip || phase == DictationPhase.Transcribing
    val canInsert get() = phase == DictationPhase.Review && !words.isNullOrBlank()
}

internal fun usableWords(text: String): Boolean = text.length <= WORD_LIMIT &&
    text.none { it.isISOControl() && it != '\n' && it != '\r' && it != '\t' }

/** Main-thread state machine. Every external callback must identify the take that created it. */
internal class DictationSession(private val changed: (DictationState) -> Unit = {}) {
    var state = DictationState()
        private set(value) {
            field = value
            changed(value)
        }

    fun active(id: Long) = state.id == id && state.active

    fun notice(note: DictationNote?) {
        if (state.phase == DictationPhase.Ready) state = state.copy(note = note)
    }

    fun begin(input: DictationInput, liveWords: Boolean): Long? {
        if (state.phase != DictationPhase.Ready) return null
        state = DictationState(
            id = state.id + 1, phase = DictationPhase.Starting, input = input,
            liveWords = input.recognizes && liveWords, words = state.words
        )
        return state.id
    }

    fun listening(id: Long) {
        if (state.id == id && state.phase == DictationPhase.Starting) {
            state = state.copy(phase = DictationPhase.Listening)
        }
    }

    fun partial(id: Long, text: String) {
        if (state.id != id || state.phase != DictationPhase.Listening || !state.liveWords) return
        if (usableWords(text) && text.isNotBlank()) state = state.copy(preview = text.trim())
    }

    fun finishing(id: Long): Boolean {
        if (state.id != id || state.phase != DictationPhase.Listening) return false
        state = state.copy(phase = DictationPhase.Finishing)
        return true
    }

    fun clipReady(id: Long): Boolean {
        if (state.id != id || state.phase != DictationPhase.Finishing || state.input != DictationInput.Hermes) return false
        state = state.copy(phase = DictationPhase.Clip)
        return true
    }

    /** This separate user action is the only transition that can start an upload. */
    fun requestTranscript(id: Long): Boolean {
        if (state.id != id || state.phase != DictationPhase.Clip || state.input != DictationInput.Hermes) return false
        state = state.copy(phase = DictationPhase.Transcribing)
        return true
    }

    fun tested(id: Long, sound: Boolean) {
        if (state.id != id || !state.capturing || state.input != DictationInput.Test) return
        reset(if (sound) DictationNote.Sound else DictationNote.Quiet)
    }

    fun result(id: Long, text: String) {
        if (state.id != id) return
        if (!(state.input.recognizes && state.capturing) && state.phase != DictationPhase.Transcribing) return
        when {
            !usableWords(text) -> fail(id, if (text.length > WORD_LIMIT) DictationNote.TooLong else DictationNote.Failure)
            text.isBlank() -> fail(id, DictationNote.NoWords)
            else -> review(text.trim())
        }
    }

    fun fail(id: Long, note: DictationNote) {
        if (!active(id)) return
        // An interruption may leave useful words, but only a person can promote a preview to an edit.
        if (state.preview.isNotBlank()) state = state.copy(phase = DictationPhase.Partial, note = note)
        else reset(note)
    }

    fun usePartial(id: Long) {
        if (state.id == id && state.phase == DictationPhase.Partial) review(state.preview)
    }

    private fun review(newWords: String) {
        val before = state.words.orEmpty()
        val joined = when {
            before.isBlank() -> newWords
            before.last().isWhitespace() -> before + newWords
            else -> "$before $newWords"
        }
        if (joined.length > WORD_LIMIT) {
            reset(DictationNote.TooLong)
            return
        }
        state = state.copy(phase = DictationPhase.Review, words = joined, preview = "", note = null)
    }

    fun edit(id: Long, text: String) {
        if (state.id != id || state.phase != DictationPhase.Review) return
        if (usableWords(text)) state = state.copy(words = text, note = null)
        else state = state.copy(note = if (text.length > WORD_LIMIT) DictationNote.TooLong else DictationNote.Failure)
    }

    fun more(id: Long) {
        if (state.id == id && state.phase == DictationPhase.Review) reset()
    }

    fun returnToReview() {
        if (state.phase == DictationPhase.Ready && state.words != null) {
            state = state.copy(phase = DictationPhase.Review, note = null)
        }
    }

    fun discardTake(id: Long) {
        if (state.id == id && (state.active || state.phase == DictationPhase.Partial)) reset()
    }

    private fun reset(note: DictationNote? = null) {
        state = DictationState(id = state.id + 1, words = state.words, note = note)
    }

    /** Claim first, including against re-entrant taps. A rejected target cannot be tried against a later draft. */
    fun insert(id: Long, onInsert: (String) -> Boolean): Boolean {
        if (state.id != id || !state.canInsert) return false
        val words = state.words.orEmpty().trim()
        state = state.copy(phase = DictationPhase.Inserting)
        val accepted = try {
            onInsert(words)
        } catch (_: Exception) {
            false
        }
        if (state.phase == DictationPhase.Inserting) {
            if (accepted) close()
            else state = state.copy(phase = DictationPhase.Stale, note = DictationNote.Stale)
        }
        return accepted
    }

    fun close() {
        if (state.phase == DictationPhase.Closed) return
        state = DictationState(id = state.id + 1, phase = DictationPhase.Closed)
    }
}
