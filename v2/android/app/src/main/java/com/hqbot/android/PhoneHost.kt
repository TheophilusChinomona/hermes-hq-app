package com.hqbot.android

import androidx.compose.runtime.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.hqbot.android.calls.CallOwner
import com.hqbot.android.phone.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext

/** One phone book for a signed-in account. The record lives beside that account's
 * local drafts. It is excluded from backups, gateway sync and offline-history eviction. */
internal class PhoneBookStore(private val disk: LocalStore, private val current: () -> String?) : PhoneVault {
    private fun path(accountId: String): String {
        check(accountId.isNotBlank() && '/' !in accountId && accountId == current())
        return accountId + "/phone/calls"
    }
    override suspend fun read(accountId: String) = withContext(storeDispatcher) {
        disk.readBinary(path(accountId))?.decodeToString(throwOnInvalidSequence = true)
    }
    override suspend fun write(accountId: String, value: String?) = withContext(storeDispatcher) {
        val key = path(accountId)
        if (value == null) disk.remove(key) else disk.writeBinary(key, value.encodeToByteArray())
    }
}

internal class PhoneHub(private val m: HqModel, disk: LocalStore) {
    @Volatile private var key: String? = null
    private val vault = PhoneBookStore(disk) { key }
    var service by mutableStateOf<PhoneServiceModel?>(null)
        private set
    var approve: (suspend (PhoneApproval) -> Boolean)? = null
    var visible: (() -> Boolean)? = null
    private var target by mutableStateOf<Pair<CallOwner, PhoneEntry>?>(null)
    private var serial = 0L
    private var last: Identity? = null
    private data class Identity(
        val user: CallOwner, val api: HqApi?, val runtime: String?, val generation: Long?,
        val route: Navigation, val canChange: Boolean, val profileKey: String
    )

    fun replace(account: Account?) {
        val old = service
        service = null
        key = null
        old?.close()
        target = null
        last = null
        if (account == null || account.engine == Engine.OPENCLAW) return
        key = account.key
        val demo = account.engine == Engine.DEMO
        service = PhoneServiceModel(account.key, demo, if (demo) null else vault, ::access,
            approve = { approval -> approve?.invoke(approval) == true }, providerRates = !demo)
    }

    fun owner(): CallOwner? {
        val active = m.account ?: return null
        val api = m.api
        if (active.key != key || active.engine == Engine.OPENCLAW || m.switching) return null
        val ref = m.selected
        val profile = ref?.profile ?: api?.profile ?: m.bot?.key ?: return null
        if (m.bots.none { it.key == profile }) return null
        return CallOwner(active.key, profile, ref?.takeUnless { it.fresh }?.sid.orEmpty(), active.engine == Engine.DEMO)
    }

    fun access(): PhoneAccess? {
        val user = owner() ?: return null
        val ref = m.selected
        val api = m.api
        val chat = m.chat
        val allow = !m.readOnly && api != null && api.profile == user.profile && m.currentGateway(api) && !m.changing &&
            (ref == null || (!ref.archived && !ref.protected && m.loading[ref.key] != true &&
                m.sending[ref.key] != true && m.answering.values.none { it } && !m.draft().uncertain &&
                m.unconfirmed.values.none { it.thread.key == ref.key } && (ref.fresh ||
                (chat != null && !chat.running && !chat.held && chat.queue.isEmpty() && chat.questions.isEmpty()))))
        val profileKey = m.prefs.child("phoneOwners").text(user.profile).ifEmpty { user.profile }
        val identity = Identity(user, api, chat?.runtime, chat?.generation, m.nav, allow, profileKey)
        if (identity != last) { last = identity; serial++ }
        return PhoneAccess(user, allow, m.inForeground && visible?.invoke() == true, profileKey, serial)
    }

    fun show(entry: PhoneEntry = PhoneEntry.Home) {
        val owner = owner()
        if (owner == null || service == null || entry is PhoneEntry.NewCall && entry.origin != owner) {
            m.notice = "Open the original Bot to review phone calls."
            return
        }
        target = owner to entry
        m.navigate("phone-calls")
    }

    fun entry(owner: CallOwner) = target?.takeIf { it.first == owner }?.second

    fun openOriginal(origin: CallOwner) {
        val current = owner() ?: return
        if (m.nav.page != "phone-calls" || !origin.valid || origin.account != current.account ||
            origin.profile != current.profile || origin.demo != current.demo) return
        val thread = m.threads.firstOrNull { it.profile == origin.profile && it.sid == origin.session }
            ?: m.selected?.takeIf { it.profile == origin.profile && it.sid == origin.session }
            ?: ThreadRef(origin.profile, origin.session, "Phone call")
        m.back()
        m.open(thread)
    }
}

@Composable internal fun PhoneBinding(m: HqModel) {
    val service = m.phones.service ?: return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    PhoneAuthentication(m, service)
    // The dedicated page handles retries and errors there. Continue an active call when
    // the user returns to its chat, only while this account and foreground are current.
    if (m.nav.page != "phone-calls") LaunchedEffect(service, m.selected?.key, lifecycle) {
        try {
            lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { service.monitor() }
        } catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) {
            if (m.phones.service === service) m.notice = "Couldn’t open private call history. Check Phone calls."
        }
    }
}

@Composable internal fun PhoneHost(m: HqModel) {
    val model = m.phones.service
    val owner = m.phones.owner()
    val entry = owner?.let(m.phones::entry)
    if (model == null || owner == null || entry == null) {
        EmptyState("Phone calls unavailable", "Return to the original Bot and account.", "Back", m::back)
        return
    }
    PhoneServicePage(model, owner, onBack = m::back, onOpenChat = m.phones::openOriginal,
        onAddToDraft = if (owner.valid && !owner.demo) m::addPhoneDraft else null, entry = entry,
        botName = m.bots.firstOrNull { it.key == owner.profile }?.let { m.styled(it).name } ?: owner.profile)
}

internal fun Draft.withPhoneDraft(value: PhoneDraft): Draft? {
    if (uncertain || value.text.isBlank() || value.callId.isBlank()) return null
    val receipt = digest(value.callId)
    if (receipt in phoneReceipts) return this
    val body = if (text.isEmpty()) value.text else text + "\n\n" + value.text
    if (body.length > 128_000) return null
    return copy(text = body, phoneReceipts = (phoneReceipts + receipt).takeLast(64))
}

private val callLink = Regex("""(?i)(?:hermes|hermes-hq|hermeshq|hq-bot)://phone-call/?\?[^\s<>()\[\]"']{1,8100}""")

internal fun proposalLinks(text: String): List<String> {
    if (text.length > 120_000 || !text.contains("://phone-call", true)) return emptyList()
    return callLink.findAll(text).take(10).map { it.value.trimEnd('.', ',', ';') }
        .distinct().filter { phoneProposalLink(it) != null }.take(3).toList()
}

@Composable internal fun PhoneContent(m: HqModel, row: Bubble) {
    if (row.partial || row.failed || row.decisionOnly || row.role !in setOf("user", "assistant")) return
    val owner = m.phones.owner()?.takeIf { it.valid } ?: return
    val result = remember(row.text, row.time) { sharedPhoneResult(row.text, row.time) }
    if (result != null) PhoneSharedResultCard(result)
    else if (row.role == "assistant") {
        val links = remember(row.text) { proposalLinks(row.text) }
        for (link in links) PhoneProposalCard(owner, link, m.phones::show)
    }
}
