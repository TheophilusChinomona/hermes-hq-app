package com.hqbot.android.tilecreation

import com.hqbot.android.HqApi
import com.hqbot.android.library.BoardEdit
import com.hqbot.android.library.LibraryFile
import com.hqbot.android.library.PINS_KEY
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TilePin
import com.hqbot.android.library.changed
import com.hqbot.android.library.fingerprint
import com.hqbot.android.library.items
import com.hqbot.android.library.json
import com.hqbot.android.library.text
import com.hqbot.android.library.validBot
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

/** Opens the existing stored session. The parent owns the return route and the untouched chat draft. */
class TileRequestChat internal constructor(val accountId: String, val profile: String, val sessionId: String) {
    override fun toString() = "TileRequestChat"
}

internal class TileResultReview(
    val reply: TileReply.Files,
    val files: List<CheckedTile>,
    val pageName: String,
    val revision: Long?,
    val at: Long,
    val binding: Any,
    val connection: HqApi
) {
    private val used = AtomicBoolean(false)
    fun take() = ensureTile(used.compareAndSet(false, true), STALE)
    override fun toString() = "TileResultReview(${files.size})"
}

internal class TileFinish(val page: String, val note: String, val revealPage: Boolean = true)
internal data class TileInbox(val requests: List<TileWork>, val unavailable: Boolean)

/** A mismatched expected revision is the one response proving the board edit was refused.
 * An exception, missing acknowledgement or partial success cannot create this proof. */
internal class RejectedTileSave private constructor(val work: TileWork) : Exception() {
    companion object {
        fun from(answer: JSONObject, work: TileWork, expected: Long): RejectedTileSave? {
            val applied = answer.optJSONObject("applied") ?: return null
            val conflict = applied.optJSONObject("ui_meta_conflicts")?.optJSONObject(PINS_KEY) ?: return null
            val actual = conflict.integer("actual") ?: return null
            if (work.saving.isEmpty() || answer.opt("ok") != false || !answer.isNull("error") ||
                conflict.integer("expected") != expected || actual == expected ||
                applied.opt("ui_meta") != false || applied.optJSONObject("ui_meta_revisions")?.has(PINS_KEY) == true ||
                answer.opt("confirm_required") == true) return null
            return RejectedTileSave(work)
        }
    }
}

/** Production HqApi objects marked demo must never be contacted. Only the in-process fixture implements this. */
internal sealed interface FictionalTileApi : HqApi

private fun JSONObject.writable(): Boolean =
    listOf("read_only", "readOnly").all { isNull(it) || opt(it) == false } &&
        (isNull("can_write") || opt("can_write") == true)

private fun JSONObject.successful(): Boolean = (isNull("ok") || opt("ok") == true) &&
    (isNull("error") || opt("error") == false || opt("error") == "")

/**
 * One instance per connection and Tiles host. Pass a resolver for other owners only when rpc is genuinely
 * bound to that Bot. The host must invalidate the instance on sign-out, account switch or lost foreground.
 * A restored record grants access to progress and chat only. It can never supply either review.
 */
internal class TileCreation(
    private val root: HqApi,
    private val store: TileCreationStore,
    private val resolveBot: (String) -> HqApi? = { null },
    private val sender: TilePromptSender? = null,
    private val current: () -> Boolean = { true },
    private val now: () -> Long = System::currentTimeMillis
) {
    val account = root.accountId
    val primary = root.profile
    val demo = root.demo
    val roster = (listOf(primary) + root.profiles).filter(::validBot).distinct()
    @Volatile private var binding: Any? = Any()

    init {
        ensureTile(account.isNotBlank() && validBot(primary) && (!demo || root is FictionalTileApi && sender == null),
            SCOPE_CHANGED)
    }

    fun suspendReviews() { binding = null }
    fun resumeReviews() { if (binding == null) binding = Any() }

    private fun connected(bot: String, token: Any) {
        ensureTile(token === binding && current() && root.accountId == account && root.profile == primary &&
            root.demo == demo && bot in roster && (bot == primary || bot in root.profiles), SCOPE_CHANGED)
    }

    private fun apiFor(bot: String): HqApi? = if (bot == primary) root else resolveBot(bot)

    private fun keyFor(bot: String) = creationScope(account, bot, demo)
    private fun journal(bot: String) = TileJournal(store, keyFor(bot), bot)

    private inner class Route(val bot: String, val token: Any) {
        val api: HqApi
        val journal = this@TileCreation.journal(bot)

        init {
            connected(bot, token)
            api = apiFor(bot) ?: throw TileProblem(NOT_CONNECTED)
            verify()
        }

        val gateway = TileGateway(api, bot, sender, ::guard)

        private fun verify() {
            connected(bot, token)
            ensureTile(api.accountId == account && api.profile == bot && api.demo == demo &&
                (!demo || api is FictionalTileApi) && apiFor(bot) === api, NOT_CONNECTED)
        }

        suspend fun guard() {
            currentCoroutineContext().ensureActive()
            verify()
        }

        suspend fun tracked(work: TileWork) {
            guard()
            ensureTile(work.scope == journal.scope && work.target.bot == bot && !work.expired(now()), STALE)
            journal.check(work)
            guard()
        }

        suspend fun board(): TileBoard {
            guard()
            val data = api.rpc("profiles.list", json("include_sessions" to false))
            guard()
            val profiles = data.items("profiles")
            val owner = profiles.singleOrNull { it.text("name") == "default" }
                ?: profiles.singleOrNull { it.opt("is_default") == true } ?: throw TileProblem(BOARD_CHANGED)
            val subject = profiles.singleOrNull { it.text("name") == bot } ?: throw TileProblem(NOT_CONNECTED)
            ensureTile(data.successful() && data.optJSONArray("profiles")?.length() == profiles.size &&
                profiles.map { it.text("name") }.distinct().size == profiles.size, BOARD_CHANGED)
            ensureTile(data.writable() && owner.writable() && subject.writable(), "This gateway is read-only.")
            val board = TileBoard.parse(data, roster)
            ensureTile(board.owner == owner.text("name") && bot in board.owners && !board.readOnly, BOARD_CHANGED)
            if (board.revision != null) ensureTile(board.revision in 0..9_007_199_254_740_991L, BOARD_CHANGED)
            return board
        }

        suspend fun inspect(file: LibraryFile) = api.checkFile(file, ::guard)

        suspend fun source(target: TileTarget): Pair<TilePin?, CheckedTile?> {
            val pin = target.resolve(board()) ?: return null to null
            val file = pin.file ?: throw TileProblem(BOARD_CHANGED)
            return pin to inspect(file)
        }

        suspend fun checkedReply(work: TileWork): TileReply {
            tracked(work)
            if (work.saving.isNotEmpty()) {
                return if (board().confirms(work)) TileReply.Saved else TileReply.Status(SAVE_UNKNOWN)
            }
            val result = gateway.check(work)
            if (result is TileReply.Files) {
                val target = work.target
                val latest = board()
                val source = target.resolve(latest)
                ensureTile(result.paths.size in 1..12 && (result.paths.size == 1 || target.format == "auto"), BAD_REPLY)
                if (target.operation == TileOperation.Change) {
                    ensureTile(result.paths.single() == source?.value,
                        "The reply points to a different tile. Check the original chat.")
                } else {
                    ensureTile(result.paths.none { path ->
                        latest.pins.any { pin -> pin.profile == bot && sameFile(pin.value, path) }
                    }, "A file in this reply is already pinned. Check Tiles and the original chat.")
                }
            }
            tracked(work)
            return result
        }

        suspend fun readResults(reply: TileReply.Files, paths: List<String>): List<CheckedTile> {
            val work = reply.work
            val target = work.target
            ensureTile(paths.isNotEmpty() && paths == reply.paths.filter { it in paths }, BAD_REPLY)
            ensureTile(checkedReply(work) == reply, "The reply changed. Check it again.")
            val page = board()
            val original = target.resolve(page)
            if (target.operation != TileOperation.Change) {
                ensureTile(page.pins.size + paths.size <= 120, "Make room in Tiles or select fewer files.")
            }
            val files = paths.map { path ->
                val result = inspect(LibraryFile(bot, path, work.session.stored, "Tile request"))
                target.accepts(result, work.before)
                result
            }
            ensureTile(files.map { it.proof.location }.distinct().size == files.size, BAD_FILE)
            if (original != null) {
                val current = inspect(original.file ?: throw TileProblem(BOARD_CHANGED))
                if (target.operation == TileOperation.Duplicate) {
                    ensureTile(current.proof == work.before,
                        "The original changed. Check it in Tiles before keeping this copy.")
                } else {
                    ensureTile(current.proof == files.single().proof, FILE_CHANGED)
                }
            }
            tracked(work)
            return files
        }

        suspend fun save(work: TileWork, current: TileBoard, next: JSONObject) {
            tracked(work)
            val revision = current.revision ?: throw TileProblem(BOARD_CHANGED)
            val answer = api.rpc("profiles.configure", json("name" to current.owner,
                "ui_meta" to json(PINS_KEY to next), "ui_meta_expected_revisions" to json(PINS_KEY to revision)))
            guard()
            RejectedTileSave.from(answer, work, revision)?.let { throw it }
            val applied = answer.optJSONObject("applied")
            ensureTile(answer.successful() && answer.opt("ok") == true && answer.opt("confirm_required") != true &&
                applied != null && applied.opt("ui_meta") == true &&
                applied.optJSONObject("ui_meta_conflicts")?.has(PINS_KEY) != true,
                SAVE_UNKNOWN)
            val refreshed = board()
            ensureTile(refreshed.confirms(work) && (refreshed.revision ?: -1L) > revision, SAVE_UNKNOWN)
        }
    }

    private fun route(bot: String, token: Any = binding ?: throw TileProblem(SCOPE_CHANGED)) = Route(bot, token)

    private fun checkTime(at: Long) {
        ensureTile(now() - at in 0 until REVIEW_LIFETIME, REVIEW_EXPIRED)
    }

    suspend fun inbox(): TileInbox {
        val token = binding ?: throw TileProblem(SCOPE_CHANGED)
        val entries = ArrayList<TileWork>()
        var unavailable = false
        for (bot in roster) {
            connected(bot, token)
            try {
                entries.addAll(journal(bot).list())
            } catch (_: TileProblem) {
                unavailable = true
            }
            connected(bot, token)
        }
        return TileInbox(entries.sortedByDescending { it.at }, unavailable)
    }

    suspend fun prepare(target: TileTarget, description: String): TileReview = safeTileCall(READ_ERROR) {
        val words = requestWords(description)
        val route = route(target.bot)
        val key = fingerprint(route.journal.scope, target.operation.name, target.sourceKey.orEmpty(), words)
        route.journal.checkRoom(target, key)
        val board = route.board()
        val original = target.resolve(board)
        val file = original?.let { route.inspect(it.file ?: throw TileProblem(BOARD_CHANGED)) }
        val id = UUID.randomUUID().toString()
        val prompt = target.prompt(words, original, id)
        route.guard()
        TileReview(target, prompt, id, original, board.page(target.page).name, file, route.journal.scope,
            now(), route.token, route.api, key)
    }

    /** The only place that can start a Bot request. Empty session creation and prompt admission are each one-shot. */
    suspend fun send(review: TileReview): TileWork = safeTileCall(READ_ERROR) {
        review.take()
        val target = review.target
        val route = route(target.bot, review.binding)
        val journal = route.journal
        ensureTile(review.scope == journal.scope && route.api === review.connection, SCOPE_CHANGED)
        checkTime(review.at)
        journal.checkRoom(target, review.intentKey, review.before)
        val (pin, source) = route.source(target)
        ensureTile(pin == review.source && source?.proof == review.before, FILE_CHANGED)
        checkTime(review.at)
        val session = safeTileCall("HQ couldn’t confirm a new chat. Check Sessions. No prompt was sent.") {
            route.gateway.create(review.id)
        }
        val pending = TileWork(journal.scope, review.id, target, now(), session,
            digest(review.prompt), review.intentKey, review.before)
        route.guard()
        journal.replace(null, pending)
        // A crash anywhere after this line leaves a read-only recovery record. Never enqueue another submit.
        try {
            route.tracked(pending)
            val (currentPin, currentFile) = route.source(target)
            ensureTile(currentPin == pin && currentFile?.proof == review.before, FILE_CHANGED)
            checkTime(review.at)
            route.tracked(pending)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (failure: Exception) {
            // Still before the first submit call, so no message could have reached this chat.
            journal.replace(pending, null)
            throw failure
        }
        try {
            val submitted = route.gateway.submit(pending, review.prompt) {
                route.tracked(pending)
                checkTime(review.at)
            }
            journal.replace(pending, submitted)
            route.guard()
            submitted
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            // A missing admission is not proof of non-delivery. Re-read local state, never resend.
            route.guard()
            journal.list().singleOrNull { it.id == pending.id } ?: throw TileProblem(UNCERTAIN)
        }
    }

    suspend fun check(work: TileWork): TileReply = safeTileCall(READ_ERROR) {
        if (work.expired(now())) return@safeTileCall TileReply.Status(
            "This request expired. Open its chat to check the result or dismiss the reminder.")
        route(work.target.bot).checkedReply(work)
    }

    suspend fun reviewFiles(reply: TileReply.Files, paths: List<String>): TileResultReview = safeTileCall(READ_ERROR) {
        val target = reply.work.target
        val route = route(target.bot)
        val files = route.readResults(reply, paths.toList())
        val board = route.board()
        target.resolve(board)
        TileResultReview(reply, files, board.page(target.page).name, board.revision, now(), route.token, route.api)
    }

    /** Refresh is acknowledgement of an in-place Bot edit. Only new files cause a shared board write. */
    suspend fun finish(review: TileResultReview): TileFinish = safeTileCall(READ_ERROR) {
        review.take()
        val reply = review.reply
        val work = reply.work
        val target = work.target
        val route = route(target.bot, review.binding)
        ensureTile(route.api === review.connection, SCOPE_CHANGED)
        checkTime(review.at)
        val files = route.readResults(reply, review.files.map { it.file.path })
        ensureTile(files == review.files, FILE_CHANGED)
        val board = route.board()
        target.resolve(board)
        ensureTile(board.revision == review.revision, BOARD_CHANGED)
        checkTime(review.at)
        if (target.operation == TileOperation.Change) {
            route.tracked(work)
            route.journal.replace(work, null)
            return@safeTileCall TileFinish(target.page, "Tile checked. Refreshing the original.", revealPage = false)
        }

        val edit = BoardEdit.Add(files.map { it.file }, target.page, target.size)
        val next = safeTileCall("Couldn’t fit the reviewed files on this page. Refresh Tiles and check its size.") {
            board.changed(edit, now())
        }
        val expected = TileBoard.decode(board.owner, board.owners, board.revision, false, next)
        val saving = work.copy(saving = files.map { expected.find(it.file.id).identity() })
        ensureTile(expected.confirms(saving), BOARD_CHANGED)
        route.tracked(work)
        checkTime(review.at)
        route.journal.replace(work, saving)
        // The intent is durable before the first and only profiles.configure call, even on cancellation.
        try {
            route.save(saving, board, next)
        } catch (rejected: RejectedTileSave) {
            route.journal.rejected(rejected)
            throw TileProblem("Tiles changed elsewhere. Nothing was added. Check the reply and review the files again.")
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            throw TileProblem(SAVE_UNKNOWN)
        }
        val note = try {
            route.journal.replace(saving, null)
            if (files.size == 1) "Added to ${review.pageName}" else "Added ${files.size} tiles to ${review.pageName}"
        } catch (_: TileProblem) {
            "Added to Tiles. Dismiss the local reminder after refreshing."
        }
        TileFinish(target.page, note)
    }

    suspend fun openChat(work: TileWork): TileRequestChat = safeTileCall(READ_ERROR) {
        val route = route(work.target.bot)
        route.journal.check(work)
        route.guard()
        TileRequestChat(account, work.target.bot, work.session.stored)
    }

    suspend fun dismiss(work: TileWork) {
        val token = binding ?: throw TileProblem(SCOPE_CHANGED)
        connected(work.target.bot, token)
        val journal = journal(work.target.bot)
        journal.check(work)
        connected(work.target.bot, token)
        journal.replace(work, null)
    }
}

private fun TileBoard.confirms(work: TileWork): Boolean {
    val target = work.target
    if (owner != target.boardOwner || work.saving.isEmpty() ||
        pages.singleOrNull { it.id == target.page }?.identity() != target.pageKey) return false
    if (target.sourceKey != null && pins.none { it.identity() == target.sourceKey && canUseSource(it) }) return false
    return work.saving.all { key ->
        pins.singleOrNull { it.identity() == key }?.let { pin ->
            pin.session == work.session.stored && pin.profile == target.bot && pin.page == target.page &&
                pin.size == target.size && canUseSource(pin)
        } == true
    }
}
