package com.hqbot.android

import androidx.compose.runtime.*
import com.hqbot.android.realtime.RealtimePage
import com.hqbot.android.calls.CallChatAccess
import com.hqbot.android.calls.CallOwner
import com.hqbot.android.calls.CallPage
import com.hqbot.android.calls.CallQuestion
import com.hqbot.android.calls.LocalCallChatAccess

internal fun ChatSnapshot.voiceQuestion(): Question? = questions.singleOrNull()?.takeIf {
    it.kind == "clarify" && !it.multiple && !it.protectedInput && !it.readOnly && !it.expired() &&
        it.session == runtime && (it.generation < 0 || it.generation == generation) && it.fields.isEmpty()
}

internal fun ChatSnapshot.voiceBlocked(bot: Bot? = null): Boolean =
    runtime.isBlank() || thread.fresh || !thread.supportsVoice(bot) || held || queue.isNotEmpty() ||
        (questions.isNotEmpty() && voiceQuestion() == null)

/** Voice only receives completed public replies. Stream chunks, tools and pending approvals stay in Chat. */
internal fun ChatSnapshot.voiceReply() = rows.lastOrNull { it.role == "assistant" && !it.partial && !it.commentary && it.text.isNotBlank() }

@Composable internal fun VoiceCall(m: HqModel) {
    val chat = m.chat
    val api = m.api
    val bot = m.bot
    if (chat == null || api == null || api.profile != chat.thread.profile || api.accountId != m.account?.key ||
        chat.thread.fresh || bot == null || bot.key != chat.thread.profile || m.engine == Engine.OPENCLAW) {
        EmptyState("This call is unavailable", "Return to Chat and check your connection.", "Back to chat", m::back)
        return
    }
    val key = chat.thread.key
    val owner = CallOwner(api.accountId, api.profile, chat.thread.sid, api.demo)
    val pending = chat.voiceQuestion()?.let { ask ->
        CallQuestion(ask.id, ask.title, ask.choices, ask.deadline.takeIf { it > 0 }) { id, answer ->
            if (m.nav.page == "call" && m.chat?.thread?.key == key && m.api === api && m.online &&
                m.chat?.voiceQuestion() == ask && ask.id == id && answer.isNotBlank()) m.answer(ask, answer)
        }
    }
    val available = m.online && !m.readOnly && !chat.voiceBlocked(bot) && m.loading[key] != true && !m.changing &&
        m.unconfirmed.values.none { it.thread.key == key && m.sending[key] != true }
    val canOpen = available && pending == null && !chat.running && m.sending[key] != true && m.currentGateway(api)
    // Resolve once per opening. A change from another device must never replace a
    // running call or switch providers while the user is reviewing the microphone.
    var preferred by remember(api, key) {
        mutableStateOf(if (canOpen) m.prefs.preferredVoice(bot.key) else VoiceEngine.Standard)
    }
    if (preferred == null) {
        LaunchedEffect(api, key) {
            preferred = api.gatewayVoiceEngine()
        }
        EmptyState("Checking voice settings…", m.styled(bot).name, "Back to Chat", m::back)
        return
    }
    var live by remember(api, key) { mutableStateOf(preferred == VoiceEngine.Gpt && canOpen) }
    if (live) {
        // canOpen is a start gate. An accepted voice turn makes Chat busy, so
        // keep this owner mounted and let its scoped observer check that turn.
        RealtimePage(api, owner.session, m.styled(bot).name,
            openChat = { m.realtimeChat(api, key) },
            openConversation = {
                if (m.nav.page == "call" && m.selected?.key == key && m.api === api) m.back()
            }, onDraft = { text ->
                check(requireNotNull(m.realtimeChat(api, key)).issue() == null)
                val existing = m.draft()
                m.edit(existing.copy(text = listOf(existing.text, text).filter { it.isNotBlank() }.joinToString("\n\n")))
                m.back()
            }, onClose = { live = false })
        return
    }
    // A stopped activity can pause recomposition while its opted-in call is still
    // active. Re-read the owning chat instead of keeping the last rendered reply.
    val monitor: () -> com.hqbot.android.calls.ChatUpdate? = remember(m, api, key, owner) {
        monitor@{
            val current = m.chat ?: return@monitor null
            if (m.nav.page != "call" || current.thread.key != key || m.api !== api ||
                !m.currentGateway(api) || m.readOnly || m.switching || m.credentialsForm) return@monitor null
            val reply = current.voiceReply()
            com.hqbot.android.calls.ChatUpdate(
                running = current.running || m.sending[key] == true,
                reply = reply?.text.orEmpty(), id = reply?.key.orEmpty(),
                blocked = current.voiceBlocked(m.bot) || current.questions.isNotEmpty() || m.loading[key] == true ||
                    m.changing || m.unconfirmed.values.any { it.thread.key == key && m.sending[key] != true },
            )
        }
    }
    val access = CallChatAccess(owner, blocked = !available, question = pending, monitor = monitor,
        preferGrok = preferred == VoiceEngine.Grok,
        realtime = if (canOpen) ({ live = true }) else null, phone = m.phones.service, openPhone = { plan ->
            if (m.api === api && m.selected?.key == key && m.nav.page == "call" && owner == m.phones.owner()) {
                if (plan == null) m.phones.show()
                else m.phones.show(com.hqbot.android.phone.PhoneEntry.NewCall(owner, com.hqbot.android.phone.PhoneProposal(plan)))
            }
        })
    val latest = chat.voiceReply()
    CompositionLocalProvider(LocalCallChatAccess provides access) {
        CallPage(api, owner.session, m.styled(bot).name, chat.running || m.sending[key] == true,
            latest?.text.orEmpty(), latest?.key.orEmpty(),
            onPhrase = { words -> m.voiceTurn(api, key, words) },
            onInterrupt = {
                if (m.api === api && m.selected?.key == key && m.nav.page == "call" && m.chat?.running == true &&
                    m.chat?.questions?.isEmpty() == true) m.interrupt()
            },
            onClose = { if (m.nav.page == "call") m.back() })
    }
}
