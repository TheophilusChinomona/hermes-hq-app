package com.hqbot.android

internal data class SessionStarter(val title: String, val symbol: String, val message: String)

/** Same precedence as ChatStarter.suggestions. Derive the list from the Bot and project only. */
internal fun sessionStarters(bot: Bot, project: Boolean): List<SessionStarter> {
    val plan = SessionStarter("Plan my day", "checklist",
        "Help me plan today. Ask what’s on my list, then suggest what to tackle first and why.")
    val update = SessionStarter("Draft a project update", "email",
        "Help me write a short project update. Ask what changed, what’s blocked and what comes next.")
    val notes = SessionStarter("Summarize my notes", "doc",
        "Summarize the notes I share into key decisions, open questions and next steps.")
    val compare = SessionStarter("Compare my options", "compare",
        "Help me compare my options. Ask what I’m choosing between and which tradeoffs matter most.")
    val words = (bot.name + " " + bot.description).lowercase().split(Regex("[^\\p{L}]+")).toSet()
    fun has(vararg terms: String) = terms.any(words::contains)
    return when {
        has("code", "coding", "developer", "engineering", "builds", "software") -> listOf(
            SessionStarter("Review recent changes", "changes",
                "Review recent changes in this project. Flag possible regressions and missing tests. Leave the files unchanged."),
            SessionStarter("Make a test plan", "checklist",
                "Help me design a test plan for a change. Ask about the feature and the risks first."),
            SessionStarter("Explain the code", "doc",
                "Walk me through the code I share. Explain the main flow, assumptions and edge cases."))
        project -> listOf(
            SessionStarter("Pick the next step", "checklist",
                "Help me decide what to do next on this project. Ask what matters most and suggest a concrete first step."),
            SessionStarter("Summarize this project", "folder",
                "Give me an overview of this project, its main files and what I should read first."), update)
        has("research", "researcher", "analysis", "analyst", "reading") -> listOf(
            compare, SessionStarter("Check a claim", "search",
                "Help me check a claim. Ask me for the claim and its source, then separate the evidence from assumptions."), notes)
        has("notes", "meetings", "notetaker") -> listOf(notes, SessionStarter("Find action items", "checklist",
            "Turn the notes I share into action items. Include owners and dates only when the notes mention them."), update)
        has("writing", "write", "writer", "editor", "email", "replies") ->
            if ("planning" in words) listOf(plan, update, notes)
            else listOf(update, SessionStarter("Polish a draft", "edit",
                "Help me tighten a draft while keeping my voice. Ask me for the text and who will read it."), notes)
        else -> listOf(plan, compare, notes)
    }
}

internal fun Draft.acceptsStarter() = text.isEmpty() && !canSend && quote.isEmpty() && seed.isEmpty() &&
    !uncertain && recording == null && phoneReceipts.isEmpty() && !voice

internal fun ThreadRef.plainSessionDraft() = fresh && !hidden && !protected && !archived && origin == null && planChat == null

internal fun HqModel.startSession(filter: String = ""): Boolean {
    if (engine == Engine.OPENCLAW || !canStartChat() || !inForeground) return false
    val bot = if (filter.isNotEmpty()) mainBotChoices(bots, prefs).singleOrNull { it.key == filter }
        else mainBot(bots, prefs, engine)
    if (bot == null || prefs.optBoolean(ASK_PROJECT)) return false
    newChat(bot)
    return true
}
