package com.hqbot.android.calls

internal data class CallOwner(val account: String, val profile: String, val session: String, val demo: Boolean) {
    val valid get() = account.isNotBlank() && profile.isNotBlank() && session.isNotBlank() &&
        session.length <= 1024 && session.none { it.isISOControl() }
}

internal data class CallOptions(
    val gatewayInput: Boolean = false,
    val gatewayVoice: Boolean = false,
    val readReplies: Boolean = true,
    val review: Boolean = false,
    val keepTranscript: Boolean = false,
    val outputId: Int? = null,
    val grokLive: Boolean = false
)

internal enum class CallStage {
    Ready, Listening, Transcribing, Review, Waiting, Speaking, Muted, Held, Ended
}

internal data class CallLine(val mine: Boolean, val text: String)
internal data class ChatUpdate(
    val running: Boolean = false,
    val reply: String = "",
    val id: String = "",
    val blocked: Boolean = false
)

/**
 * One instance per account, Bot and saved session. Only an explicit start, resume or unmute
 * may open the mic from rest. Every transition that invalidates asynchronous work advances
 * ticket, even when starting another capture in the same phase.
 */
internal data class CallTurn(
    val stage: CallStage = CallStage.Ready,
    val ticket: Long = 0,
    val options: CallOptions = CallOptions(),
    val muted: Boolean = false,
    val running: Boolean = false,
    val blocked: Boolean = false,
    val knownIds: Set<String> = emptySet(),
    val draft: String = "",
    val spokenRequest: String = "",
    val lines: List<CallLine> = emptyList(),
    val transcriptStart: Int = 0,
    val sent: Int = 0,
    val replies: Int = 0,
    val reason: String = "",
    val silenceSince: Long = 0,
    val lastAudio: String = "",
    val echoUntil: Long = 0
) {
    val active get() = stage != CallStage.Ready && stage != CallStage.Ended
    val capturing get() = stage == CallStage.Listening || stage == CallStage.Transcribing
    val inForegroundCall get() = active && stage != CallStage.Held
    val canStart get() = !running && !blocked && stage == CallStage.Ready

    private fun move(to: CallStage, note: String = "") =
        copy(stage = to, ticket = ticket + 1, draft = "", spokenRequest = "", reason = note)

    private fun nextInput(now: Long) = when {
        blocked || running -> hold("Review this chat before resuming.")
        muted -> move(CallStage.Muted)
        else -> move(CallStage.Listening).copy(silenceSince = now)
    }

    fun start(settings: CallOptions, now: Long): CallTurn =
        if (!canStart) this else copy(options = settings).nextInput(now)

    fun keepTranscript(keep: Boolean): CallTurn {
        if (stage != CallStage.Held || options.keepTranscript == keep) return this
        return copy(options = options.copy(keepTranscript = keep), transcriptStart = sent + replies)
    }

    fun resume(now: Long, settings: CallOptions = options): CallTurn {
        if (stage != CallStage.Held || blocked || running) return this
        // Granting transcript storage on resume cannot save earlier, unapproved speech.
        val first = if (options.keepTranscript && settings.keepTranscript) transcriptStart else sent + replies
        return copy(options = settings, transcriptStart = first).nextInput(now)
    }

    fun hold(note: String = "Microphone and playback are off."): CallTurn =
        if (inForegroundCall) move(CallStage.Held, note) else this

    fun end(): CallTurn = if (stage == CallStage.Ended) this else move(CallStage.Ended)

    fun toggleMic(now: Long): CallTurn {
        if (!inForegroundCall) return this
        val updated = copy(muted = !muted)
        return when {
            stage == CallStage.Muted -> updated.nextInput(now)
            capturing -> updated.move(CallStage.Muted)
            else -> updated // Muting input must not interrupt the Bot's reply.
        }
    }

    fun toggleSpeech(now: Long): CallTurn {
        if (!inForegroundCall) return this
        val updated = copy(options = options.copy(readReplies = !options.readReplies))
        return if (stage == CallStage.Speaking) updated.finishedSpeech(ticket, now) else updated
    }

    fun transcribing(id: Long): CallTurn =
        if (id == ticket && stage == CallStage.Listening) copy(stage = CallStage.Transcribing) else this

    fun heard(id: Long, raw: String, now: Long): CallTurn {
        if (id != ticket || !capturing || muted || blocked || running || options.grokLive) return this
        val text = phraseWords(raw)
        if (text.isBlank() || (now < echoUntil && likelyEcho(text, lastAudio))) {
            return if (now - silenceSince >= 120_000) hold("No speech for two minutes.")
            else move(CallStage.Listening)
        }
        if (text.length > 40_000 || containsPrivateText(text)) {
            return hold("Use Chat to review long or private messages. Nothing was sent.")
        }
        if (stopCall(text)) return end()
        return if (options.review) move(CallStage.Review).copy(draft = text) else send(text)
    }

    fun liveResult(id: Long, value: GrokResult, now: Long): CallTurn {
        if (id != ticket || !capturing || muted || blocked || running || !options.grokLive) return this
        if (value.input.isBlank() || containsPrivateText(value.input) ||
            (now < echoUntil && likelyEcho(value.input, lastAudio))) return hold("Check the live transcript before resuming.")
        if (stopCall(value.input)) return end()
        if (value.request != null) {
            return move(CallStage.Review).copy(draft = value.request.request, spokenRequest = value.input)
        }
        if (value.output.isBlank() || value.pcm == null || containsPrivateText(value.output)) {
            return hold("Grok Live returned no complete reply.")
        }
        val result = copy(lines = (lines + CallLine(true, value.input) + CallLine(false, value.output)).takeLast(100),
            sent = sent + 1, replies = replies + 1)
        return if (options.readReplies) result.move(CallStage.Speaking) else result.nextInput(now)
    }

    fun edit(text: String): CallTurn =
        if (stage == CallStage.Review && text.length <= 40_000) copy(draft = text) else this

    fun approve(id: Long): CallTurn {
        if (stage != CallStage.Review || id != ticket || blocked || running) return this
        val text = phraseWords(draft)
        if (text.isBlank() || containsPrivateText(text) || (options.grokLive && spokenRequest.isBlank())) return this
        return if (stopCall(text)) end() else send(text)
    }

    fun discard(id: Long, now: Long): CallTurn =
        if (stage == CallStage.Review && ticket == id) nextInput(now) else this

    // The sole transition that authorizes one coordinator submission. Waiting updates
    // retain this ticket and cannot submit a phrase again.
    private fun send(words: String) = move(CallStage.Waiting).copy(
        lines = (lines + CallLine(true, words)).takeLast(100),
        sent = sent + 1
    )

    fun chat(update: ChatUpdate, now: Long): CallTurn {
        val id = update.id.takeIf { it.isNotBlank() && it.length <= 1024 }
        val changed = copy(running = update.running, blocked = update.blocked)
        val observed = if (id == null || id in knownIds) changed else changed.copy(knownIds = knownIds + id)
        if (update.blocked) return observed.hold("A request needs review in Chat.")
        if (stage != CallStage.Waiting) {
            return if (update.running) observed.hold("Another turn started in Chat.") else observed
        }
        // The parent may publish its new final row before clearing running. Never read
        // while running, and never treat an old ID with different text as a new result.
        if (update.running || id == null || id in knownIds || update.reply.isBlank()) return changed
        if (hasCallProposal(update.reply)) {
            return observed.hold(if (proposalFrom(update.reply) != null)
                "Review the proposed phone call. No number was dialed."
            else "Open Chat to review the phone links. No number was dialed.")
        }
        val text = spokenWords(update.reply)
        if (text.isBlank()) return observed.hold("Check the reply in Chat before resuming.")
        val result = observed.copy(lines = (lines + CallLine(false, text)).takeLast(100), replies = replies + 1)
        return if (options.readReplies) result.move(CallStage.Speaking) else result.nextInput(now)
    }

    fun finishedSpeech(id: Long, now: Long): CallTurn {
        if (stage != CallStage.Speaking || ticket != id) return this
        return copy(lastAudio = lines.last().text, echoUntil = now + 4_000).nextInput(now)
    }

    fun failure(id: Long, note: String): CallTurn = if (id == ticket) hold(note) else this
}
