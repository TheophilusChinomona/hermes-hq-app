package com.hqbot.android.projects

internal data class RepositoryLink(
    val project: String?,
    val path: String,
    val main: String,
    val publicRepo: String? = null,
    val mirror: Boolean = false,
)

internal enum class PullState(val label: String) {
    None("No PR"), Draft("Draft"), Open("Open"), Merged("Merged"), Closed("Closed"), Unknown("Unknown");

    companion object {
        fun parse(raw: String?) = entries.firstOrNull { it.name.equals(raw, ignoreCase = true) }
    }
}

internal enum class CheckState(val label: String) {
    Passed("Passed"), Failed("Failed"), Running("Running");

    companion object {
        fun parse(raw: String?) = entries.firstOrNull { it.name.equals(raw, ignoreCase = true) }
    }
}

internal data class CheckRun(
    val name: String,
    val state: CheckState,
    val summary: String = "",
    val url: String? = null,
)

internal data class Checks(
    val state: CheckState,
    val passed: Long,
    val failed: Long,
    val running: Long,
    val runs: List<CheckRun> = emptyList(),
) {
    val total get() = passed + failed + running
    val words get() = when (state) {
        CheckState.Failed -> "${failed.coerceAtLeast(1)} of $total checks failing"
        CheckState.Running -> "${running.coerceAtLeast(1)} of $total checks running"
        CheckState.Passed -> if (total == 1L) "1 check passed" else "$total checks passed"
    }
}

internal data class ChangeSize(val files: Long, val additions: Long, val deletions: Long) {
    val counts get() = "+$additions −$deletions"
}

internal data class ChangedFile(
    val path: String,
    val additions: Long?,
    val deletions: Long?,
    val binary: Boolean = false,
    val patch: String? = null,
    val cut: Boolean = false,
) {
    val detail get() = when {
        binary -> "Binary file"
        cut && patch == null -> "Too large to show here"
        additions != null && deletions != null -> "+$additions −$deletions"
        else -> null
    }
}

internal data class PullItem(
    val state: PullState,
    val number: Long? = null,
    val repo: String = "",
    val branch: String = "",
    val base: String = "",
    val title: String = "",
    val url: String? = null,
    val size: ChangeSize? = null,
    val checks: Checks? = null,
    val files: List<ChangedFile> = emptyList(),
    val comments: List<String> = emptyList(),
) {
    val label get() = state.label + (number?.let { " #$it" } ?: "")
    val place get() = listOfNotNull(
        repo.ifBlank { null },
        branch.takeIf(String::isNotBlank)?.let { if (base.isEmpty()) it else "$it → $base" },
    ).joinToString(" · ")
    val pending get() = state == PullState.Open || state == PullState.Draft

    /** Only an integer or a simple ref can enter an automatically prepared request. */
    fun request(fix: Boolean, manual: Boolean): String? {
        if (manual || !pending || (number != null && number <= 0)) return null
        if (fix) return if (number != null && checks?.state == CheckState.Failed)
            "The checks on pull request #$number are failing. Fix them." else null
        if (number != null) return "Merge pull request #$number."
        if (!safeRef(branch) || (base.isNotEmpty() && !safeRef(base))) return null
        return if (base.isEmpty()) "Merge the branch $branch." else "Merge the branch $branch into $base."
    }
}

internal data class ReviewStatus(
    val lead: PullItem,
    val others: List<PullItem> = emptyList(),
    val manual: Boolean = false,
    val hasItems: Boolean = false,
) {
    val state get() = if (manual) PullState.Closed else lead.state
    val items get() = listOf(lead) + others
    val states get() = if (manual || others.isEmpty()) setOf(state)
        else items.map { it.state }.filterNot { it == PullState.None }.toSet().ifEmpty { setOf(state) }
    val canMark get() = manual || state in listOf(PullState.Draft, PullState.Unknown) ||
        (hasItems && state == PullState.Open)
    val summary: String get() {
        val pending = items.count { it.pending } - if (!manual && lead.pending) 1 else 0
        return (if (manual) "Closed by you" else lead.label) + when {
            pending == 0 -> ""
            manual || !lead.pending -> " · $pending pending"
            else -> " · $pending more pending"
        }
    }
}

private val repositoryPattern = Regex("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}")
private val githubPrefix = Regex("^(?:(?:https?://|ssh://git@)?github\\.com/|git@github\\.com:)", RegexOption.IGNORE_CASE)
private val refPattern = Regex("[A-Za-z0-9][A-Za-z0-9_./-]{0,199}")

internal fun safeRef(value: String) = refPattern.matches(value) && ".." !in value && "//" !in value &&
    !value.endsWith('/') && !value.endsWith('.') && !value.endsWith(".lock")

/** null means malformed. A blank string deliberately selects the repository's own origin. */
internal fun publicRepository(text: String): String? {
    val word = text.trim()
    if (word.isEmpty()) return ""
    val prefix = githubPrefix.find(word) ?: return word.takeIf(repositoryPattern::matches)
    val parts = word.drop(prefix.value.length).substringBefore('?').substringBefore('#').split('/')
    if (parts.size < 2) return null
    val repo = parts[1].replace(Regex("\\.git$", RegexOption.IGNORE_CASE), "")
    return (parts[0] + "/" + repo).takeIf(repositoryPattern::matches)
}

internal fun validPullLink(url: String, number: Long?, repo: String): String? {
    if (number == null || number < 1) return null
    val target = url.removePrefix("https://github.com/").removeSuffix("/pull/$number")
    if (!repositoryPattern.matches(target) || (repo.isNotBlank() && !target.equals(repo, true))) return null
    return url.takeIf { it == "https://github.com/$target/pull/$number" }
}

internal fun validCheckLink(url: String): String? = url.takeIf {
    it.length <= 1024 && it.startsWith("https://github.com/") &&
        it.length > "https://github.com/".length && it.none { c -> c.isWhitespace() || c.isISOControl() || c == '\\' }
}

internal enum class DiffKind { Header, Context, Added, Removed }
internal data class DiffLine(val number: Long?, val kind: DiffKind, val text: String)

private val hunkHeader = Regex("^@@ -(\\d+)(?:,\\d+)? \\+(\\d+)(?:,\\d+)? @@")

/** Count the original side on deletion and the target side on insertion. Never guess a missing line number. */
internal fun diffLines(patch: String): List<DiffLine> {
    var before = 0L
    var after = 0L
    var inside = false
    return buildList {
        patch.lineSequence().forEach { line ->
            when {
                line.startsWith("@@") -> {
                    val groups = hunkHeader.find(line)?.groupValues
                    val a = groups?.get(1)?.toLongOrNull()
                    val b = groups?.get(2)?.toLongOrNull()
                    inside = a != null && b != null && a <= Int.MAX_VALUE && b <= Int.MAX_VALUE
                    before = a ?: 0
                    after = b ?: 0
                    add(DiffLine(null, DiffKind.Header, line))
                }
                line.startsWith("\\") || line.isEmpty() -> Unit
                !inside -> add(DiffLine(null, DiffKind.Header, line))
                line.startsWith('-') -> add(DiffLine(before++, DiffKind.Removed, line))
                line.startsWith('+') -> add(DiffLine(after++, DiffKind.Added, line))
                line.startsWith(' ') -> {
                    add(DiffLine(after++, DiffKind.Context, line))
                    before++
                }
                else -> add(DiffLine(null, DiffKind.Header, line))
            }
        }
    }
}

internal fun lineRequest(path: String, line: DiffLine, note: String): String? {
    val number = line.number ?: return null
    val clean = note.trim()
    if (clean.isEmpty() || !validIdentifier(path) || '`' in path || number <= 0 || line.kind == DiffKind.Header) return null
    val side = if (line.kind == DiffKind.Removed) "original line" else "line"
    // Don't silently include code, check output or comments from the repository in a draft.
    return "In `$path` $side $number\n\n$clean"
}

internal enum class Stage(val label: String) {
    Ready("Ready for review"), Needs("Needs you"), Active("Active"), Done("Done")
}

internal fun isDone(chat: ProjectChat, options: ProjectOptions, review: ReviewStatus?, now: Long): Boolean {
    if (chat.state != ChatState.Quiet) return false
    if (chat.archived) return true
    if (chat.pinned || chat.key in options.pins) return false
    if (options.coding && options.autoDone.merged && review?.state == PullState.Merged) return true
    val days = options.autoDone.days ?: return false
    return chat.time?.let { now - it > days * 86_400_000L } == true
}

private fun failing(chat: ProjectChat, review: ReviewStatus?): Boolean =
    !chat.archived && review != null && !review.manual && review.lead.pending &&
        (review.lead.checks?.let { it.state == CheckState.Failed || it.failed > 0 } == true)

internal fun stageOf(chat: ProjectChat, review: ReviewStatus?, done: Boolean): Stage {
    if (chat.needsInput || (chat.unread && !chat.working)) return Stage.Needs
    if (!chat.working && (done || chat.archived)) return Stage.Done
    if (failing(chat, review)) return Stage.Needs
    val checks = review?.lead?.checks
    if (!chat.working && review?.state == PullState.Open && checks != null &&
        checks.state == CheckState.Passed && checks.passed > 0 && checks.failed == 0L && checks.running == 0L
    ) return Stage.Ready
    if (!chat.working && (review?.state == PullState.Merged || review?.state == PullState.Closed)) return Stage.Done
    return Stage.Active
}

internal data class ProjectFilter(
    val chatState: ChatState? = null,
    val stage: Stage? = null,
    val pull: PullState? = null,
    val profile: String? = null,
    val lane: BranchLane? = null,
) {
    val active get() = this != ProjectFilter()
    fun matches(chat: ProjectChat, review: ReviewStatus?, bucket: Stage) =
        (chatState == null || chatState == chat.state) && (stage == null || stage == bucket) &&
            (pull == null || review?.states?.contains(pull) == true) &&
            (profile == null || chat.profile == profile) &&
            (lane == null || lane.includes(chat))
}

internal data class ChatGroup(val title: String, val chats: List<ProjectChat>)

internal fun groupChats(
    chats: List<ProjectChat>,
    options: ProjectOptions,
    reviews: Map<String, ReviewStatus>,
    now: Long,
    filter: ProjectFilter = ProjectFilter(),
): List<ChatGroup> {
    fun pinned(chat: ProjectChat) = chat.pinned || chat.key in options.pins
    fun done(chat: ProjectChat) = isDone(chat, options, reviews[chat.key], now)
    fun stage(chat: ProjectChat) = stageOf(chat, reviews[chat.key], done(chat))
    val rows = chats.distinctBy { it.key }.filter { filter.matches(it, reviews[it.key], stage(it)) }
        .sortedByDescending { it.time }
    val newest = options.sort == ProjectSort.Newest
    if (options.coding && !newest) {
        val buckets = rows.groupBy { stage(it) }
        return Stage.entries.mapNotNull { bucket ->
            val members = buckets[bucket] ?: return@mapNotNull null
            val sorted = members.sortedWith(compareByDescending<ProjectChat> { pinned(it) }.thenBy {
                val review = reviews[it.key]
                when (bucket) {
                    Stage.Needs -> when { it.needsInput -> 0; failing(it, review) -> 1; else -> 2 }
                    Stage.Active -> when {
                        it.working -> 0
                        review?.lead?.checks?.state == CheckState.Running -> 1
                        review?.lead?.pending == true -> 2
                        else -> 3
                    }
                    else -> 0
                }
            })
            ChatGroup(bucket.label, sorted)
        }
    }
    val (completed, live) = rows.partition { done(it) }
    val ranked = if (newest) live else live.sortedBy { it.state.ordinal }
    val (decisions, rest) = ranked.partition {
        !options.coding && options.sort == ProjectSort.NeedsFirst && it.needsInput
    }
    val (pins, active) = rest.partition { pinned(it) }
    return buildList {
        fun group(title: String, list: List<ProjectChat>) {
            if (list.isNotEmpty()) add(ChatGroup(title, list))
        }
        group("Needs you", decisions)
        group("Pinned", pins)
        if (options.sort == ProjectSort.ByStatus) {
            ChatState.entries.forEach { state -> group(state.label, active.filter { it.state == state }) }
        } else group("Active", active)
        group("Done", completed)
    }
}

internal data class ProjectCallbacks(
    val open: (String, String) -> Unit,
    val newChat: (String, Project) -> Unit,
    val draft: (String) -> Unit,
)

internal data class Decision(
    val title: String,
    val body: String,
    val accept: String,
    val destructive: Boolean = false,
    val cancel: String = "Cancel",
    val proceed: () -> Unit,
)

/** The only bridge to the composer. Constructing or dismissing a preview has no side effects. */
internal fun reviewDraft(
    project: Project,
    chat: ProjectChat,
    bot: String,
    title: String,
    request: String,
    warning: String?,
    callbacks: ProjectCallbacks,
    close: () -> Unit,
): Decision {
    var accepted = false
    return Decision(
        title,
        listOfNotNull(
            "${project.name} · $bot\n${chat.title}",
            warning,
            request,
            "Open this chat and put the request in its composer for review. Nothing will be sent.",
        ).joinToString("\n\n"),
        "Add to chat draft",
    ) {
        if (!accepted) {
            accepted = true
            close()
            callbacks.open(chat.profile, chat.id)
            callbacks.draft(request)
        }
    }
}
