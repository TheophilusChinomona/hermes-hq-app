package com.hqbot.android.offers

import org.json.JSONArray
import org.json.JSONObject

internal const val TASKS_PATH = "/api/plugins/hermes-hq-push/tasks"
internal const val SHARED_PROFILE = "default"

private fun JSONObject.index(key: String): Map<String, List<JSONObject>>? {
    val rows = objectArray(key) ?: return null
    return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }
        .groupBy { it.opt("id") as? String ?: "" }
}

private fun JSONObject.objectArray(key: String): JSONArray? {
    val raw = valueOf(key) ?: return null
    require(raw is JSONArray)
    return raw
}

private fun Map<String, List<JSONObject>>.unique(id: String): JSONObject? =
    this[id]?.let { requireNotNull(it.singleOrNull()) }

private val spaces = Regex("""\s+""")
private fun String.normalName() = trim().lowercase().replace(spaces, " ")
private fun Collection<String>.distinctNames(): Boolean = map { it.normalName() }.distinct().size == size

private fun JSONObject.sectionStamp() = SectionStamp(identifier(), required("name", 512), botOrNull())

/**
 * A short-lived index for one unconditional GET. The session keeps only the typed items
 * attached to its own replies. An absent collection is different from an empty collection.
 */
internal class OfferBoard(raw: JSONObject) {
    init {
        require(!raw.failed() && raw.valueOf("detail") == null && raw.flag("unchanged") != true)
    }

    val revision = raw.revision()
    private val tasks = requireNotNull(raw.index("tasks"))
    private val offers = raw.index("offers")
    private val sections = raw.index("sections")
    private val goals = raw.index("goals")
    private val settings = raw.objectAt("settings")
    private val enabled = raw.flag("enabled") != false && settings?.flag("enabled") != false
    private val writable = raw.writesAllowed() && settings?.writesAllowed() != false
    private val lists = raw.flag("lists") == true
    private val teams = raw.flag("goal_bots") == true && settings?.flag("goals") != false

    fun card(source: ReplyOffer, canWrite: Boolean, completed: TaskStamp?): OfferCardState {
        if (!enabled) return unavailable(source, "Tasks is disabled on this gateway.")
        if (source.kind == OfferKind.CLOSE && !lists ||
            source.kind == OfferKind.LIST && (!lists || sections == null) ||
            source.kind != OfferKind.CLOSE && source.kind != OfferKind.LIST && (!teams || goals == null) ||
            source is Proposed && offers == null) {
            return unavailable(source, "This gateway can’t review these proposals here.")
        }
        val allowed = canWrite && writable && !source.locked
        return try {
            val card = when (source) {
                is Closure -> closeCard(source, completed)
                is Proposed -> proposalCard(source)
            }
            if (!allowed && card.actions.isNotEmpty()) {
                OfferCardState(source, card.status, notice = "Review only. Changes are unavailable here.", item = card.item)
            } else card
        } catch (_: Exception) {
            changed(source)
        }
    }

    private fun closeCard(source: Closure, completed: TaskStamp?): OfferCardState {
        val original = source.task
        val task = tasks.unique(source.id)?.taskStamp()
            ?: return OfferCardState(source, OfferStatus.MISSING, notice = "This task is no longer on the list.")
        require(task.belongsTo(source.scope) && task.who == original.who && task.who != "bot" &&
            task.title == original.title && task.rev >= original.rev)
        val item = ReviewedItem(task = task)
        if (original.bot != null && task.bot != original.bot ||
            original.chatSession != null && task.chatSession != original.chatSession ||
            original.section != null && task.section != original.section ||
            original.goal != null && task.goal != original.goal ||
            original.milestone != null && task.milestone != original.milestone ||
            original.due != null && task.due != original.due) return changed(source, item)
        if (task.status == "done") {
            // An unrelated edit after completion must never become the revision used by Undo.
            val proven = completed == task || source.askedDone && task.rev == original.rev
            val undo = if (task.writable && proven) listOf(OfferAction.UNDO_COMPLETION) else emptyList()
            return OfferCardState(source, OfferStatus.DONE, undo, item = item)
        }
        if (source.askedDone || completed != null && task.rev > completed.rev && task.reason == null) {
            require(task.rev > original.rev)
            return OfferCardState(source, OfferStatus.REOPENED, item = item)
        }
        val reason = task.reason
        val requested = requireNotNull(original.reason)
        if (reason == null || reason.by != requested.by || reason.text != requested.text ||
            requested.at != null && requested.at != reason.at) return changed(source, item)
        if (reason.kept) return OfferCardState(source, OfferStatus.KEPT_OPEN, item = item)
        if (task.rev != original.rev || task.status != original.status || task.status == "working") return changed(source, item)
        if (!task.writable) return OfferCardState(source, OfferStatus.PROPOSED, notice = "This task is read-only.", item = item)
        return OfferCardState(source, OfferStatus.PROPOSED,
            listOf(OfferAction.MARK_DONE, OfferAction.KEEP_OPEN), item = item)
    }

    private fun proposalCard(source: Proposed): OfferCardState {
        val raw = offers?.unique(source.id)
            ?: return OfferCardState(source, OfferStatus.MISSING, notice = "This proposal expired or was replaced. Check the latest reply.")
        val proposal = raw.proposal()
        val d = proposal.details
        require(d.kind == source.kind && d.bot == source.scope.profile && d.session != null && source.scope.ownsSession(d.session))
        require(source.goalHint == null || source.goalHint == d.goal || source.goalHint.equals(d.title, true))
        source.original?.let { original ->
            // Compact history may omit ownership and date. Only the authoritative row can supply them.
            val old = original.details
            require(old.copy(bot = old.bot ?: d.bot, session = old.session ?: d.session, at = old.at ?: d.at) == d)
            if (original.state == proposal.state && original.rev != null) require(proposal.rev == original.rev)
            if (original.state != "new") require(proposal.state == original.state || proposal.state == "undone")
        }
        val answered = ReviewedItem(proposal = proposal)
        when (proposal.state) {
            "declined" -> return OfferCardState(source, OfferStatus.DECLINED, item = answered)
            "undone" -> return OfferCardState(source, OfferStatus.UNDONE, item = answered)
        }
        val waiting = proposal.state == "new"
        if (waiting) {
            require(proposal.added.isEmpty() && proposal.madeMilestones.isEmpty() && proposal.madeGoal == null &&
                proposal.kept.isEmpty() && proposal.answeredAt == null && proposal.moveState == null &&
                proposal.listed == null && proposal.plan == null && proposal.inGoal == null)
            require(d.tasks.map { it.title }.distinctNames() && d.milestones.map { it.title }.distinctNames())
            require(!anotherPending(d))
        }
        val goal = goalFor(proposal)
        val section = sectionFor(proposal)
        if (waiting) {
            val milestones = goal?.milestones.orEmpty().keys + d.milestones.map { it.title }
            require(d.tasks.all { it.milestone == null || it.milestone in milestones })
            // The server filters duplicates at proposal time. A new task can have appeared
            // on the destination since then, even if the offer itself is byte-for-byte equal.
            if (goal != null || section != null) {
                val titles = d.tasks.map { it.title.normalName() }.toSet()
                require(tasks.values.none { rows -> rows.any {
                    val same = goal != null && it.opt("goal") == goal.id || section != null && it.opt("section") == section.id
                    same && it.opt("status") != "done" && (it.opt("title") as? String)?.normalName() in titles
                } })
            }
        }
        val moving = if (d.move.isNotEmpty() && proposal.moveState != "left") d.move.map { requested ->
            val task = requireNotNull(tasks.unique(requested.id)).taskStamp()
            require(task.title == requested.title && task.status !in setOf("done", "working") && task.writable)
            if (proposal.moveState == "moved") require(section != null && task.section == section.id)
            else require(section == null || task.section != section.id)
            task
        } else emptyList()
        val added = proposal.added.mapIndexed { index, id ->
            val row = requireNotNull(tasks.unique(id))
            val task = row.taskStamp()
            require(row.words("notes") == d.tasks.getOrNull(index)?.notes)
            val origin = row.objectAt("source")
            if (origin?.opt("kind") == "chat") {
                require(origin.botOrNull("profile")?.let { it == d.bot } != false &&
                    origin.words("session_id", 1024)?.let { it == d.session } != false &&
                    origin.idOrNull("offer")?.let { it == d.id } != false)
            }
            task
        }
        val item = ReviewedItem(proposal, goal = goal, section = section, added = added, moving = moving)
        val status = if (waiting) OfferStatus.PROPOSED else OfferStatus.ACCEPTED
        if (!proposal.writable) return OfferCardState(source, status, notice = "This proposal is read-only.", item = item)
        if (!waiting) {
            if (!item.matchesAddedItems()) {
                return OfferCardState(source, OfferStatus.CHANGED,
                    notice = "HQ shows an acceptance, but the linked items changed. Check Tasks.", item = item)
            }
            if (added.any { it.rev != 1L || it.edited || it.status != "open" || !it.writable }) {
                return OfferCardState(source, status, notice = "Added tasks changed. Review them in Tasks.", item = item)
            }
        }
        val actions = buildList {
            if (waiting) {
                add(OfferAction.ACCEPT)
                if (d.newList && d.tasks.isNotEmpty()) add(OfferAction.WITHOUT_LIST)
                if (d.kind == OfferKind.GOAL && (d.tasks.isNotEmpty() || d.milestones.isNotEmpty())) add(OfferAction.GOAL_ONLY)
                if (d.kind == OfferKind.GOAL_TASKS) add(OfferAction.JUST_TASKS)
                add(OfferAction.DECLINE)
            } else {
                if (proposal.moveState == "new" && moving.isNotEmpty() && section != null) {
                    add(OfferAction.MOVE)
                    add(OfferAction.LEAVE)
                }
                add(OfferAction.UNDO_ACCEPTANCE)
            }
        }
        return OfferCardState(source, status, actions, item = item)
    }

    private fun anotherPending(details: ProposalDetails): Boolean = offers.orEmpty().values.any { rows ->
        rows.any { other ->
            if (other.opt("id") == details.id || other.opt("state") != "new" || other.opt("bot") != details.bot ||
                other.opt("session_id") != details.session || other.opt("held") == true) false
            else {
                val kind = runCatching { kindOf(other.words("kind")) }.getOrNull()
                kind == details.kind && if (details.goal != null) other.opt("goal") == details.goal
                    else ((other.opt("list") as? String) ?: (other.opt("title") as? String)).equals(details.title, true)
            }
        }
    }

    private fun sectionFor(proposal: Proposal): SectionStamp? {
        val d = proposal.details
        if (d.kind != OfferKind.LIST || proposal.listed == false) return null
        val all = requireNotNull(sections)
        val named = all.values.flatten().filter { (it.opt("name") as? String).equals(d.title, true) }
        if (d.newList && proposal.state == "new") {
            require(named.isEmpty())
            return null
        }
        val row = named.single()
        require(row.writesAllowed())
        val section = row.sectionStamp()
        require(all.unique(section.id) != null && (d.section == null || d.section == section.id))
        if (d.newList) require(section.bot == d.bot)
        return section
    }

    private fun goalFor(proposal: Proposal): GoalStamp? {
        val d = proposal.details
        if (d.kind == OfferKind.LIST) return null
        val all = requireNotNull(goals)
        val waiting = proposal.state == "new"
        val id = if (d.kind == OfferKind.GOAL) proposal.madeGoal else d.goal
        if (waiting) {
            val name = if (d.kind == OfferKind.GOAL) d.title else d.setup?.name
            if (name != null) require(all.values.flatten().none { it.opt("id") != id &&
                (it.opt("status") as? String) in setOf("active", "paused") && (it.opt("title") as? String).equals(name, true) })
            if (d.kind == OfferKind.GOAL) return null
        }
        val raw = requireNotNull(all.unique(requireNotNull(id)))
        val goal = raw.goalStamp()
        require(raw.writesAllowed() && goal.status == "active")
        require(goal.title == (if (waiting) d.title else d.setup?.name ?: d.title))
        if (d.kind in setOf(OfferKind.PLAN, OfferKind.CHECK_IN, OfferKind.GOAL)) require(goal.lead == d.bot)
        if (waiting) {
            require(goal.milestones.size + d.milestones.size <= 30)
            require((goal.milestones.values + d.milestones).map { it.title }.distinctNames())
            d.setup?.let {
                require((it.why == null || goal.why == null) && (it.due == null || goal.due == null) &&
                    (it.measure == null || goal.measure == null))
            }
        }
        return goal
    }

    fun unchanged(task: TaskStamp): Boolean = tasks.unique(task.id)?.taskStamp() == task

    /** A successful answer may not have removed the items the original decision added. */
    fun undoVerified(before: ReviewedItem, after: Proposal): Boolean {
        if (after.state != "undone" || after.added.isNotEmpty() ||
            after.madeGoal != null || after.madeMilestones.isNotEmpty()) return false
        val old = requireNotNull(before.proposal)
        if (after.kept.any { it !in old.added && it != old.madeGoal }) return false
        if (old.added.any { (it in after.kept) != (tasks.unique(it) != null) }) return false
        val made = old.madeGoal
        if (made != null && (made in after.kept) != (goals?.unique(made) != null)) return false
        old.details.goal?.let { id ->
            val target = goals?.unique(id)?.goalStamp() ?: return false
            if (after.kept.isEmpty() && old.madeMilestones.any { it in target.milestones }) return false
            old.details.setup?.let { setup ->
                if (setup.name != null && target.title == setup.name ||
                    setup.why != null && target.why == setup.why || setup.due != null && target.due == setup.due ||
                    setup.measure != null && target.measure == setup.measure) return false
            }
        }
        val section = before.section
        if (section != null) {
            if (old.moveState == "moved" && before.moving.any { prior ->
                val task = tasks.unique(prior.id)?.taskStamp()
                task == null || task.rev <= prior.rev || task.section == section.id
            }) return false
            val exists = sections?.unique(section.id) != null
            if (!old.details.newList && !exists) return false
            if (old.details.newList && exists != tasks.values.any { rows ->
                rows.any { it.opt("section") == section.id }
            }) return false
        }
        return true
    }
}

/** Validate distinct server-issued task IDs, their owners, and the actual list/goal links. */
internal fun ReviewedItem.matchesAddedItems(): Boolean {
    val p = proposal ?: return false
    val d = p.details
    val withPlan = d.kind != OfferKind.GOAL || p.plan != false
    val expected = if (withPlan) d.tasks else emptyList()
    val linkedGoal = if (p.inGoal == false) null else goal
    if (added.size != expected.size || p.added.size != added.size) return false
    if (d.kind == OfferKind.LIST && (p.listed == false) != (section == null)) return false
    if (d.kind != OfferKind.LIST && goal == null) return false
    if (d.kind == OfferKind.GOAL &&
        (goal?.why != d.why || goal?.due != d.due || goal?.measure != d.measure)) return false
    if (d.kind == OfferKind.PLAN || d.kind == OfferKind.GOAL) {
        val milestones = if (withPlan) d.milestones else emptyList()
        if (p.madeMilestones.map { goal?.milestones?.get(it) } != milestones) return false
        val setup = d.setup
        if (setup?.why != null && goal?.why != setup.why || setup?.due != null && goal?.due != setup.due ||
            setup?.measure != null && goal?.measure != setup.measure) return false
    }
    return expected.zip(added).all { (requested, saved) ->
        val milestone = requested.milestone
        saved.title == requested.title && saved.who == requested.who && saved.due == requested.due &&
            (saved.who != "bot" || saved.bot == (requested.bot ?: d.bot)) &&
            saved.section == section?.id && saved.goal == linkedGoal?.id &&
            when {
                milestone == null || linkedGoal == null -> saved.milestone == null
                saved.milestone == null -> false
                else -> saved.milestone == milestone || linkedGoal.milestones[saved.milestone]?.title == milestone
            }
    }
}

internal fun unavailable(source: ReplyOffer, message: String) =
    OfferCardState(source, OfferStatus.UNAVAILABLE, notice = message)

internal fun changed(source: ReplyOffer, item: ReviewedItem? = null): OfferCardState {
    val line = if (source is Closure) {
        if (item?.task?.status == "open") "This task changed and is still open. Check Tasks."
        else "This task changed. Check the current version in Tasks."
    } else "This proposal or its destination changed. Review the latest version in Tasks."
    return OfferCardState(source, OfferStatus.CHANGED, notice = line, item = item)
}
