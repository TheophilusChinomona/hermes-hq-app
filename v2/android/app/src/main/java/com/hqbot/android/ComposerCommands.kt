package com.hqbot.android

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

internal class ComposerCommands(
    private val m: HqModel, private val thread: ThreadRef, private val gateway: MobileGateway?,
    private val scope: CoroutineScope,
) {
    var catalog by mutableStateOf(ComposerCatalog.read(m.engine))
        private set
    var open by mutableStateOf(false)
    var error by mutableStateOf("")
    var loading by mutableStateOf(false)
    var working by mutableStateOf(false)
    var replacing by mutableStateOf<Pair<ComposerCommand, Draft>?>(null)
    var review by mutableStateOf<CommandReview?>(null)
    var result by mutableStateOf<CommandResponse?>(null)
    var dismissed by mutableStateOf<String?>(null)
    private var loaded = false
    val favorites get() = m.prefs.namesOf("commandStars")
    private fun current() = m.api === gateway && m.selected?.key == thread.key
    fun favorite(entry: ComposerCommand) {
        if (current()) m.updateSet("commandStars", entry.name)
    }

    suspend fun load(force: Boolean = false) {
        if (gateway !is HermesGateway || !current() || !m.currentGateway(gateway) || loading || loaded && !force) return
        error = ""
        loading = true
        try {
            val next = gateway.commandCatalog(m.chat?.runtime.orEmpty())
            if (current()) { catalog = next; loaded = true }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = "Only built-in commands are available." }
        finally { loading = false }
    }

    fun pick(item: ComposerCommand, replace: Draft? = null) {
        if (!current() || working) return
        val draft = m.draft()
        if (replace != null && draft != replace) {
            replacing = null
            m.notice = "Your draft changed. Select the command again."
            return
        }
        if (draft.uncertain) { m.notice = "Review the unconfirmed message first."; return }
        if (draft.text.isNotBlank() && commandPrefix(draft.text) == null && replace == null) {
            replacing = item to draft
            return
        }
        open = false
        replacing = null
        val input = item.name + if (item.acceptsText) " " else ""
        m.edit(draft.editing().copy(text = input))
        dismissed = input
    }

    fun handle(draft: Draft, sheet: (String) -> Unit, branch: () -> Unit): Boolean {
        val text = draft.text.trim()
        if (text == "/") { open = true; return true }
        val name = commandName(text) ?: return false
        if (m.engine == Engine.OPENCLAW && name !in setOf("/btw", "/new", "/stop", "/help", "/title", "/save")
            && !(name == "/model" && text.none(Char::isWhitespace))) return false
        if (name == "/save" || m.engine == Engine.DEMO && sampleReplyCommand(name)) return false
        if (!current() || working) return true
        if (draft.files.isNotEmpty() || draft.links.isNotEmpty() || draft.quote.isNotEmpty()) {
            m.notice = "Remove attachments and quoted replies before using a command."
            return true
        }
        val argument = text.dropWhile { !it.isWhitespace() }.trim()
        fun action(next: () -> Unit) {
            if (m.draft() != draft) return
            m.edit(Draft())
            next()
        }
        when {
            name == "/helpers" && m.engine == Engine.DEMO && argument.isEmpty() && !draft.uncertain ->
                action { sheet("demo-helpers") }
            name == "/help" -> action { open = true }
            name == "/new" && argument.isEmpty() && thread.planChat != null -> action {
                m.notice = "This item keeps one chat. Start another from Sessions."
            }
            name == "/new" && argument.isEmpty() -> m.bot?.let { bot -> action { m.newChat(bot) } }
            name == "/status" && argument.isEmpty() -> action { m.navigate("inspector") }
            name == "/stop" && argument.isEmpty() -> action {
                if (m.chat?.running == true) m.interrupt() else m.notice = "This chat has no running reply."
            }
            name in setOf("/model", "/reasoning") && argument.isEmpty() -> action { sheet("model") }
            name == "/usage" && argument.isEmpty() && m.pages.any { it.id == "usage" } -> action { m.navigate("usage") }
            name == "/branch" && !thread.fresh && m.engine != Engine.OPENCLAW && argument.isEmpty() -> action(branch)
            name == "/queue" && argument.isEmpty() && m.engine != Engine.OPENCLAW -> action { sheet("queue") }
            name == "/queue" && m.engine != Engine.OPENCLAW -> {
                if (m.chat?.running == true && !argument.startsWith('/')) {
                    m.edit(draft.copy(text = argument))
                    m.send()
                } else m.notice = "Queue a message while this Bot is replying."
            }
            name == "/title" -> when {
                thread.fresh || thread.archived || m.isMain(thread) -> m.notice = "Choose a saved, editable chat first."
                argument.isBlank() || argument.length > 100 || argument.any(Char::isISOControl) -> m.notice = "Enter a short title after /title."
                else -> review = CommandReview(name, argument, draft, m.chat?.runtime.orEmpty())
            }
            name == "/compress" && gateway is HermesGateway -> {
                val plan = m.chat?.let { CompressReview.create(it, draft.input, argument, gateway.authority) }
                if (plan == null) m.notice = "Open a saved, idle chat and finish any pending requests before compressing."
                else review = CommandReview(name, argument, draft, plan.owner, catalog.find(name), plan)
            }
            gateway is HermesGateway && catalog.find(name)?.gateway == true -> {
                val active = m.chat
                val command = requireNotNull(catalog.find(name))
                when {
                    active == null || active.runtime.isBlank() || thread.fresh || thread.archived || thread.protected ->
                        m.notice = "Open a saved, editable chat to run a gateway command."
                    active.running && !command.busy -> m.notice = "Wait for this reply to finish first."
                    !command.validArgument(argument) -> m.notice = "That option isn’t offered by this gateway."
                    else -> review = CommandReview(name, argument, draft, active.runtime, command)
                }
            }
            gateway is HermesGateway && loading && !loaded -> m.notice = "Commands are still loading. Try again in a moment."
            else -> m.notice = "This command isn’t available here. Open Commands to see your options."
        }
        return true
    }

    fun run(request: CommandReview) {
        if (working || review !== request || !current()) return
        review = null
        if (m.draft() != request.draft) {
            m.notice = "Your draft changed. Review the command again."
            return
        }
        if (request.command == null) {
            if (request.name == "/title") {
                val selected = m.selected
                if (selected == null || !m.online || m.readOnly || m.changing || selected.protected ||
                    selected.archived || m.isMain(selected)) {
                    m.notice = "Open an editable chat and try again."
                    return
                }
                m.changeChat(selected, title = request.argument) {
                    if (current() && m.draft() == request.draft) m.edit(Draft())
                }
            }
            return
        }
        val api = gateway as? HermesGateway ?: return
        fun ready() = current() && m.currentGateway(api) && m.chat?.runtime == request.runtime &&
            m.draft() == request.draft && m.chat?.questions.isNullOrEmpty() && m.loading[thread.key] != true &&
            m.changing.not() && m.sending[thread.key] != true && m.selected?.protected == false && m.selected?.archived == false &&
            m.inForeground && m.nav.page == "conversation" &&
            (request.command.busy || m.chat?.running == false) &&
            (request.compress == null || m.chat?.let(request.compress::matches) == true)
        if (!ready()) { m.notice = "The conversation changed. Review the command again."; return }
        working = true
        // Commit the result sheet and draft change together on the UI dispatcher.
        scope.launch(Dispatchers.Main.immediate) {
            var started = false
            try {
                val compression = request.compress
                if (compression != null) {
                    val resumed = api.rpc("session.resume", obj("session_id" to thread.sid, "omit_messages" to true))
                    val params = compression.params(thread, resumed)
                    if (!ready()) {
                        if (current()) m.notice = "The conversation changed. Review the command again."
                        return@launch
                    }
                    started = true
                    val receipt = api.compress(compression, params)
                    if (!current() || !m.currentGateway(api) || m.chat?.runtime != request.runtime) return@launch
                    if (m.draft() == request.draft) m.edit(Draft())
                    val output = compressionSummary(receipt)
                    val tip = receipt.text("target_session_id")
                    if (receipt.text("status") !in setOf("preview", "pending", "aborted") && !receipt.optBoolean("lock_held")) {
                        if (tip.isNotBlank() && tip != thread.sid && tip.length <= 512 && tip.none(Char::isISOControl)) {
                            m.open(thread.copy(sid = tip))
                            m.notice = output.take(260)
                            return@launch
                        }
                        m.refreshChat()
                    }
                    result = CommandResponse(request.name, output)
                    return@launch
                }
                val next = api.commandCatalog(request.runtime)
                if (next.find(request.name) != request.command || !ready()) {
                    if (current()) { catalog = next; m.notice = "The gateway changed. Review the command again." }
                    return@launch
                }
                val line = request.name.drop(1) + if (request.argument.isEmpty()) "" else " " + request.argument
                started = true
                val answer = api.rpc("slash.exec", obj("session_id" to request.runtime, "command" to line,
                    "ask_owner" to "slash:" + id()))
                if (!current() || !m.currentGateway(api) || m.chat?.runtime != request.runtime) return@launch
                if (m.draft() == request.draft) m.edit(Draft())
                result = commandResponse(request.name, answer)
            } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
                if (current()) m.notice = if (started) "No receipt arrived. Check the chat before trying again." else e.notice()
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (current()) m.notice = if (started) "Couldn’t confirm the result. Check the gateway before running it again." else e.notice()
            } finally { working = false }
        }
    }
}

internal class CommandReview(
    val name: String, val argument: String, val draft: Draft, val runtime: String, val command: ComposerCommand? = null,
    val compress: CompressReview? = null,
)

@Composable internal fun rememberCommands(m: HqModel, ref: ThreadRef, draft: Draft): ComposerCommands {
    val scope = rememberCoroutineScope()
    val commands = remember(m.api, ref.key) { ComposerCommands(m, ref, m.api, scope) }
    val visible = commands.open || commandName(draft.text) != null || draft.text == "/"
    LaunchedEffect(commands, visible, m.online) { if (visible) commands.load() }
    LaunchedEffect(draft.text) { if (draft.text != commands.dismissed) commands.dismissed = null }
    return commands
}
