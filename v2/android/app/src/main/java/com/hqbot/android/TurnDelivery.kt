package com.hqbot.android

/** One reviewed attempt. No mutation is retried by this path, including after reconnect.
 * The caller records the intended words before dispatch, separately from the composer's draft. */
internal suspend fun TurnPlan.execute(
    service: MobileGateway,
    replacement: Draft?,
    valid: (ChatSnapshot) -> Boolean,
    beforePost: () -> Unit,
    applyHead: (ChatSnapshot) -> Unit,
    sampleCut: (ChatSnapshot) -> Unit
): Receipt? {
    if (service.profile != chat.thread.profile || !valid(chat) || replaces != (replacement != null) ||
        replacement != null && (replacement.text != words(replacement.text) || replacement.files.isNotEmpty() || replacement.links.isNotEmpty() ||
            replacement.quote.isNotEmpty() || replacement.voice || replacement.seed.isNotEmpty()))
        throw GatewayError("Review the conversation again.")
    val head = when (protocol) {
        RevisionProtocol.CANONICAL -> {
            val committed = service.cutReviewedTurn(this) { valid(chat) }
            val cut = cut()
            applyHead(cut)
            // Subsequent writes must match the exact committed head. A different revision,
            // runtime, newly visible activity or a lost foreground all stop the second request.
            val fresh = service.open(chat.thread)
            if (!committed.matches(this, fresh) || !valid(cut))
                throw GatewayError("The chat changed after it was rewound. Check it before sending.")
            fresh
        }
        RevisionProtocol.SAMPLE -> {
            if (!service.demo) throw GatewayError()
            cut().copy(revision = chat.revision + 1).also(sampleCut)
        }
        RevisionProtocol.MOBILE -> {
            val draft = requireNotNull(replacement)
            var fresh = service.open(chat.thread)
            val visited = mutableSetOf<Int>()
            while (fresh.rows.none { it.rowId == prompt.rowId } && service is HermesGateway && valid(chat)) {
                val offset = fresh.older ?: break
                if (!visited.add(offset) || fresh.rows.size > chat.rows.size + 100) break
                val (older, next) = service.history(chat.thread, offset)
                fresh = fresh.copy(rows = older + fresh.rows, older = next)
            }
            val params = truncateParams(fresh, draft)
            if (!valid(chat)) throw GatewayError("Review the changed conversation first.")
            beforePost()
            val response = service.rpc("prompt.submit", params)
            val (cut, ack) = afterTruncation(response)
            applyHead(cut)
            return ack
        }
    }
    applyHead(head)
    if (replacement == null) return null
    if (!valid(head)) throw GatewayError("Check the current chat before sending the replacement.")
    beforePost()
    return service.post(head, replacement, emptyList(), ModelChoice())
}

internal fun ChatSnapshot.replacedPrompt(replacement: Draft, receipt: Receipt): ChatSnapshot {
    val user = Bubble(replacement.input, "user", replacement.text, timeNow(), inputId = "hq-" + replacement.input,
        rowId = receipt.userRowId, admission = receipt.admission)
    return copy(thread = thread.copy(preview = user.text, updated = user.time), rows = rows + user,
        generation = maxOf(receipt.generation, generation), activeAdmission = receipt.admission,
        running = receipt.status != "terminal")
}
