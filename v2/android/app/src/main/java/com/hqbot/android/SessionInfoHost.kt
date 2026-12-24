package com.hqbot.android

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import com.hqbot.android.sessioninfo.*

private fun Long?.sessionCount() = this?.takeIf { it in 0..Int.MAX_VALUE.toLong() }?.toInt()

internal fun ChatUsage.forSheet() = SessionUsage(
    total = total, input = input, output = output, contextUsed = used, contextMax = max,
    contextPercent = percent, contextEstimated = estimated, costUsd = cost, prompt = prompt,
    reasoning = reasoning, calls = calls.sessionCount(), compressions = compressions.sessionCount(),
    cacheHitPercent = cacheHit, tokensPerSecond = speed, secondsPerCall = latency, cacheWarmUntil = warmUntil
)

internal fun sessionDetails(
    saved: ThreadRef, snapshot: ChatSnapshot?, bot: Bot?, account: Account, link: LinkState,
    price: String? = null, visible: Boolean = true
): SessionFacts {
    val chat = snapshot?.takeIf { it.thread.key == saved.key && !saved.archived }
    val row = saved.savedInfo
    val live = chat?.liveInfo
    val choice = chat?.model?.takeIf { it.model.isNotBlank() }
    val named = bot?.takeIf { it.key == saved.profile }
    // Never label a past conversation with the Bot's current default model.
    val model = choice?.model ?: row.model.ifBlank { if (saved.fresh) named?.model else null }
    val reasoning = live?.effort.orEmpty().ifBlank { choice?.reasoning.orEmpty() }
    val usage = live?.usage?.takeIf { it != ChatUsage() }?.forSheet()
    val knownTotal = if (row.input != null && row.output != null && row.input <= Long.MAX_VALUE - row.output)
        row.input + row.output else null
    return SessionFacts(
        title = saved.title, model = model, provider = choice?.provider,
        answeredBy = live?.answeredBy?.takeIf { it.isNotBlank() && !model.isNullOrBlank() }
            ?.let { ModelFallback(model.orEmpty(), it) },
        reasoning = when (reasoning.lowercase()) {
            "xhigh", "extra_high", "extra-high" -> "Extra High"
            else -> reasoning.replace('_', ' ').replaceFirstChar { it.uppercase() }
        }, fast = live?.fast == true,
        usage = usage ?: knownTotal?.let { SessionUsage(total = it, input = row.input, output = row.output) },
        price = price.takeIf { choice != null },
        row = SessionInfoStoredRow(row.model, saved.cwd, row.branch, row.actualCost, row.estimatedCost,
            row.messages.sessionCount(), row.source, row.handoff),
        liveCwd = live?.cwd, liveBranch = live?.branch,
        profile = saved.profile, sessionId = saved.sid.takeIf { it.isNotBlank() },
        gateway = SessionInfoRows.host(account.base),
        gatewayNote = when (link) {
            LinkState.ONLINE -> "Connected"
            LinkState.CONNECTING, LinkState.STARTING -> "Reconnecting…"
            LinkState.SIGN_IN -> "Sign-in needed"
            LinkState.OFFLINE -> "Offline"
        },
        names = SessionInfoNames(profile = { named?.name?.ifBlank { it } ?: it }),
        live = visible
    )
}

@Composable
internal fun SessionInfoHost(m: HqModel, ref: ThreadRef, listed: Boolean = false, close: () -> Unit) {
    val account = m.account ?: return
    val context = LocalContext.current
    val id = ref.key
    val owner = remember(id) { account.key }
    val opening = remember(id) { m.nav.page }
    val roster = m.threads.singleOrNull { it.key == id }
    val saved = if (ref.archived || roster == null) ref else roster
    val chat = m.chats[id]?.takeIf { it.thread.key == id && !saved.archived }
    val bot = m.bots.singleOrNull { it.key == ref.profile }?.let(m::styled)
    val transport = (m.api as? HermesGateway)?.takeIf { it.profile == ref.profile && m.currentGateway(it) }
    fun current() = m.account?.key == owner && !m.credentialsForm && !m.switching && m.inForeground &&
        m.nav.page == opening && (listed || m.selected?.key == id) && id !in m.deletingKeys
    val active = current()
    LaunchedEffect(id, active) {
        if (!active && m.inForeground) close()
    }
    // A request belongs to this opening and runtime. A reconnect may replace both.
    LaunchedEffect(id, transport, chat?.runtime, chat?.subscription, active) {
        if (!active || listed || transport == null || chat == null || !m.online || chat.runtime.isBlank()) return@LaunchedEffect
        refreshChatUsage(transport, chat, {
            if (current() && m.api === transport && m.currentGateway(transport)) m.chats[id] else null
        }) { updated -> m.chats[id] = updated }
    }
    val facts = sessionDetails(saved, chat, bot, account, m.link, chat?.model?.let { transport?.sessionPrice(it) }, active)
    SessionInfoSheet(facts, ::current, onCopy = { words ->
        current() && ToolClipboard.copy(context, words, "Session Info") == "Copied."
    }, onClose = close)
}
