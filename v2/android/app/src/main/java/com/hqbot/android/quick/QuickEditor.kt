@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.quick

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import com.hqbot.android.favoriteChoices

@Composable
internal fun FavoriteEditor(session: QuickSession, screen: QuickScreen.Setup) {
    val initial = screen.initial
    val board = session.board
    val nav = session.nav
    val scope = session.scope
    var tile by remember {
        val clean = if (initial.kind == "link" && safeAddress(initial["url"]) == null)
            initial.change("url" to null) else initial
        mutableStateOf(clean)
    }
    var nameEdited by remember { mutableStateOf(screen.existing) }
    val original = board.find(initial.id)
    val changed = if (screen.existing) original?.signature != initial.signature else original != null
    val type = tile.type
    val error = when {
        changed -> "This action changed or was removed. Reopen the latest copy."
        type == null || !tile.belongsTo(scope) -> "This action can’t be edited here."
        tile["name"].isBlank() -> "Name this action."
        board.pages.none { it.id == tile.pageId } -> "Select an available page."
        tile.kind == "dashboard-tile" && tile["pin"].isNotEmpty() && board.tiles.any {
            it.id != tile.id && it.kind == tile.kind && it["pin"] == tile["pin"] && it.belongsTo(scope)
        } -> "That tile is already in Favorites."
        else -> issue(tile, scope, board.prompts, session.feed)
    }
    fun update(value: QuickTile) {
        tile = value
        nav.dirty = tile.signature != initial.signature
    }
    PanelHeader(if (screen.existing) "Edit action" else "Set up", nav::back,
        if (screen.existing) "Save" else "Add", enabled = error == null) {
        if (error == null) {
            val saved = tile.change("name" to tile["name"].trim())
            if (session.commit(board.put(saved).choose(saved.pageId),
                    if (screen.existing) "Saved ${saved.title}" else "Added ${saved.title}")) {
                if (initial.signature != saved.signature) nav.removeTransient(tile.id)
                nav.home(saved.id)
            }
        }
    }
    FormBody {
        if (type == null || !tile.belongsTo(scope) || changed) {
            Hint(error ?: "Unavailable", error = true)
            return@FormBody
        }
        Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(18.dp)) {
            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                QuickGlyph(tile["symbol"], tile["color"], 44.dp,
                    if (tile.data.flag("showAvatar") || tile.kind == "bot-card") tile.bot else "")
                Column(Modifier.weight(1f)) {
                    Text(tile.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Hint(type.detail)
                }
            }
        }
        QuickField("Name", tile["name"], modifier = Modifier.testTag("quick.setup.name"), limit = 80) {
            nameEdited = true
            update(tile.change("name" to it))
        }
        if (tile.kind == "routine") {
            RoutineSteps(session, tile, ::update)
        } else {
            TargetFields(session, tile, step = false, update = { next, suggested ->
                update(if (!nameEdited && !suggested.isNullOrBlank()) next.change("name" to suggested) else next)
            })
        }
        if (board.pages.size > 1 || board.pages.none { it.id == tile.pageId }) {
            Choice("Favorites page", tile.pageId, board.pages.associate { it.id to it.name }) { update(tile.onPage(it)) }
        }
        if (scope.account.isNotEmpty()) {
            ToggleRow("Use only on this gateway", tile["gatewayId"].isNotEmpty()) { on ->
                update(tile.change("gatewayId" to scope.account.takeIf { on }))
            }
        }
        if (!tile.section) {
            HorizontalDivider()
            SectionTitle("Size")
            OptionChips(sizeNames.filterKeys { it in type.sizes }, tile.size) { update(tile.resize(it)) }
        }
        if (!tile.card && !tile.section) {
            if (tile.size != "mini") ToggleRow("Short height", tile.short) { checked ->
                update(tile.change("short" to true.takeIf { checked }))
            }
            if (tile.kind in hasAvatar) ToggleRow("Show Bot face", tile.data.flag("showAvatar")) { on ->
                update(tile.change("showAvatar" to true.takeIf { on }))
            }
            if (!tile.data.flag("showAvatar")) {
                SectionTitle("Icon")
                val icons = (pageSymbols + quickTypes.values.associate { it.symbol to it.title })
                FlowRow {
                    for ((symbol, label) in icons) {
                        IconToggleButton(
                            checked = symbol == tile["symbol"],
                            onCheckedChange = { update(tile.change("symbol" to symbol)) },
                            colors = IconButtonDefaults.iconToggleButtonColors(
                                checkedContainerColor = MaterialTheme.colorScheme.primaryContainer,
                                checkedContentColor = MaterialTheme.colorScheme.onPrimaryContainer
                            )
                        ) { Icon(symbolFor(symbol), "Use $label icon") }
                    }
                }
            }
            SectionTitle("Color")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (color in colors) FilterChip(
                    selected = tile["color"] == color, onClick = { update(tile.change("color" to color)) },
                    label = { Text(color.replaceFirstChar { it.titlecase() }) }, leadingIcon = {
                        Icon(Icons.Rounded.Circle, null, tint = quickTint(color), modifier = Modifier.size(15.dp))
                    }
                )
            }
        }
        if (error != null) Hint(error, error = true)
    }
}

@Composable
private fun TargetFields(
    session: QuickSession,
    tile: QuickTile,
    step: Boolean,
    update: (QuickTile, String?) -> Unit
) {
    val scope = session.scope
    val kind = tile.kind
    val required = kind in botRequired || kind == "run-job"
    if (required || kind in botOptional) {
        val choices = linkedMapOf<String, String>()
        if (!required) choices[""] = if (kind == "add-task") "For me" else "Overview"
        for (bot in scope.choices) choices[bot] = scope.recipient(bot)
        val selected = if (kind in jobKinds && tile["job"].isNotEmpty()) tile["job"].substringBefore('|') else tile.bot
        Choice("Bot", selected, choices, empty = if (choices.isEmpty()) "No Bots available" else "Choose a Bot") { bot ->
            if (bot != selected || tile.bot.isNotEmpty() && tile.bot != bot) {
                val next = tile.change(
                    "bot" to bot.ifBlank { null }, "botName" to bot.takeIf { it.isNotBlank() }?.let(scope::label),
                    "job" to null, "jobName" to null, "sessionId" to null, "sessionTitle" to null,
                    "project" to null, "projectId" to null, "projectName" to null, "folderPath" to null,
                    "folderName" to null, "boardSlug" to null, "boardName" to null, "columnStatus" to null
                )
                val suggestion = when (kind) {
                    "open-chat", "bot-card" -> scope.label(bot)
                    "inline-ask", "quick-ask" -> "Ask ${scope.label(bot)}"
                    else -> null
                }
                update(next, suggestion)
            }
        }
    }
    when (kind) {
        "new-chat", "send", "prompt" -> {
            if (kind == "new-chat") {
                ReferenceField(session, tile, "Project", "project", "projectName", "No project", update)
                Hint("HQ checks the saved project before starting a chat.")
            }
            if (kind == "prompt") {
                val prompts = session.board.prompts
                val choices = linkedMapOf("" to "Independent copy")
                prompts.forEach { choices[it.id] = it.displayTitle }
                val chosen = prompts.singleOrNull { it.id.equals(tile["promptId"], ignoreCase = true) }
                Choice("Prompt library", chosen?.id ?: tile["promptId"], choices) { id ->
                    val found = prompts.singleOrNull { it.id == id }
                    update(tile.change("promptId" to found?.id,
                        "message" to (found?.text ?: chosen?.text ?: tile["message"])), found?.displayTitle)
                }
                if (tile["promptId"].isNotEmpty()) {
                    if (chosen == null) {
                        Hint("The original is missing. Review this saved copy before using it.", error = true)
                        Text(tile["message"], style = MaterialTheme.typography.bodyMedium)
                        OutlinedButton({ update(tile.change("promptId" to null), null) }) { Text("Use saved copy") }
                    } else {
                        Text(chosen.text, style = MaterialTheme.typography.bodyMedium)
                        if (chosen.text != tile["message"]) {
                            OutlinedButton({ update(tile.change("message" to chosen.text), null) }) { Text("Update stored copy") }
                        }
                    }
                }
            }
            if (kind != "prompt" || tile["promptId"].isEmpty()) {
                QuickField(if (kind == "new-chat") "First message (optional)" else "Message", tile["message"],
                    lines = 3, limit = TEXT_LIMIT, placeholder = "Summarize {{topic}} in three points.") { text ->
                    val next = tile.change("message" to text.ifEmpty { null })
                    update(when {
                        step -> next
                        kind == "new-chat" -> next.change("flag" to false)
                        else -> next
                    }, null)
                }
            }
            if (!step && kind in setOf("send", "prompt")) {
                ToggleRow("Open as a draft only", tile.data.flag("flag") || tile.data.flag("draftOnly")) { draft ->
                    update(tile.change("flag" to draft, "draftOnly" to draft), null)
                }
                if (!tile.data.flag("flag") && !tile.data.flag("draftOnly"))
                    Hint("When Bot Chat is ready, you can send from the review or open a draft instead.")
            }
            Hint("Use {{topic}} for a field you’ll fill in at review. Saved text is part of Favorites. Leave out private details.")
        }
        "slash-command" -> {
            QuickField("Command", tile["command"], limit = 1000, placeholder = "/status") {
                update(tile.change("command" to it), it.substringBefore(' ').take(60))
            }
            OptionChips((LocalCommandStars.current + listOf("/status", "/usage", "/help")).distinct().associateWith { it },
                tile["command"]) {
                update(tile.change("command" to it), it)
            }
            Hint("Opens a plain text draft. No command is executed here.")
        }
        "page", "open-page" -> {
            Choice("Destination", tile["page"], quickRoutes.filterKeys { it in scope.routes }) { id ->
                val label = quickRoutes.getValue(id)
                update(tile.change("page" to id, "pageName" to label), label)
            }
        }
        "run-job", "job-card" -> {
            ReferenceField(session, tile, "Job", "job", "jobName", if (kind == "job-card") "Upcoming jobs" else null, update)
            if (kind == "run-job") Hint("Open the job in Jobs or review a run here. Starting a job requires confirmation.")
        }
        "goal" -> ReferenceField(session, tile, "Goal", "goalId", "goalName", null, update)
        "chat-session" -> ReferenceField(session, tile, "Conversation", "sessionId", "sessionTitle", null, update)
        "group-chat" -> ReferenceField(session, tile, "Group chat", "roomKey", "roomName", null, update)
        "dashboard-tile", "open-tile" -> ReferenceField(session, tile, "Tile", "pin", "pinName", null, update)
        "dashboard-page" -> ReferenceField(session, tile, "Tiles page", "dashboardPageId", "dashboardPageName", "Main", update)
        "kanban" -> {
            ReferenceField(session, tile, "Board", "boardSlug", "boardName", "Current board", update)
            QuickField("Column (optional)", tile["columnStatus"], placeholder = "ready") {
                update(tile.change("columnStatus" to it.ifBlank { null }), null)
            }
        }
        "tasks" -> {
            val availableLists = favoriteChoices(tile)
            val views = linkedMapOf<String, String>().apply {
                putAll(taskViews)
                (availableLists ?: session.feed.cards).filter {
                    it.kind == "tasks" && it.profile == tile.bot && it.available && it.target.startsWith("list:")
                }.forEach { put(it.target, it.name) }
            }
            val view = tile["taskView"].ifEmpty { "today" }
            if (view.startsWith("list:")) views.putIfAbsent(view, tile["taskViewName"].ifBlank { "Custom list" })
            if ("tasks" !in session.feed.completeKinds) views["list:"] = "Other list"
            Choice("Task view", view, views) { id ->
                update(tile.change("taskView" to id, "taskViewName" to views[id]), views[id])
            }
            if (view.startsWith("list:") && "tasks" !in session.feed.completeKinds) {
                QuickField("List ID", view.removePrefix("list:")) {
                    update(tile.change("taskView" to "list:$it", "taskViewName" to "Custom list"), null)
                }
            }
        }
        "usage" -> {
            SectionTitle("Period")
            OptionChips(listOf(7, 30, 90).associate { it.toString() to "$it days" }, tile.target()) {
                update(tile.change("days" to it.toInt()), null)
            }
        }
        "files-folder" -> {
            val choices = favoriteChoices(tile).orEmpty().associate { it.target to it.name }
            if (choices.isNotEmpty()) Choice("Project folder", tile["folderPath"], choices, empty = "Choose a project") { path ->
                update(tile.change("folderPath" to path, "folderName" to choices[path]), choices[path])
            }
            QuickField("Folder path", tile["folderPath"], limit = 500) {
                val name = it.trimEnd('/').substringAfterLast('/')
                update(tile.change("folderPath" to it, "folderName" to name), name)
            }
            Hint("Use the full path on the selected Bot. You'll review it before Files opens.")
        }
        "link" -> {
            QuickField("Web address", tile["url"], limit = 2048, placeholder = "https://example.com/guide") {
                update(tile.change("url" to it), null)
            }
            Hint("Use HTTPS to open in a browser. Leave out sign-in details, queries and fragments.")
        }
        "section" -> ToggleRow("Collapse section", tile.data.flag("collapsed")) { yes ->
            update(tile.change("collapsed" to true.takeIf { yes }), null)
        }
        "quick-ask", "inline-ask" -> Hint("You can review a draft in chat or show a saved answer here.")
    }
}

/** A catalog choice binds the exact target, with an explicit ID field if the host has no catalog. */
@Composable
private fun ReferenceField(
    session: QuickSession, tile: QuickTile, label: String, key: String, nameKey: String,
    optional: String?, update: (QuickTile, String?) -> Unit
) {
    val kind = tile.feedKind()
    val owner = tile.targetBot()
    val list = (favoriteChoices(tile) ?: session.feed.cards).filter {
        it.kind == kind && it.available && it.target.isNotEmpty() && it.columnStatus.isEmpty() &&
            (it.profile == owner || (kind == "job-card" && owner.isEmpty() && session.scope.knows(it.profile)))
    }
    val items = list.groupBy { it.target }.filterValues { it.size == 1 }.mapValues { it.value.single() }
    val options = linkedMapOf<String, String>()
    if (optional != null) options[if (kind == "dashboard-page") HOME else ""] = optional
    for ((target, row) in items) {
        options[target] = if (kind == "job-card") "${row.name} · ${session.scope.label(row.profile)}" else row.name
    }
    if (items.isNotEmpty() || kind in session.feed.completeKinds) {
        val empty = if (options.isEmpty()) "No ${label.lowercase()} available" else "Choose a ${label.lowercase()}"
        Choice(label, tile[key], options, empty = empty) { id ->
            val name = items[id]?.name ?: if (id.isNotBlank()) optional else null
            var chosen = tile.change(key to id.ifBlank { null }, nameKey to name)
            if (kind == "project") chosen = chosen.change("projectId" to null)
            if (kind == "kanban") chosen = chosen.change("columnStatus" to null)
            if (kind == "job-card" && id.isNotEmpty()) {
                val bot = id.substringBefore('|')
                chosen = chosen.change("bot" to bot, "botName" to session.scope.label(bot))
            }
            update(chosen, if (kind == "project") null else name)
        }
    } else {
        val job = key == "job"
        if (job && owner.isEmpty()) {
            Hint("Choose a Bot first to reference one job.")
        } else {
            val value = if (job) tile[key].substringAfter('|', "") else tile[key]
            QuickField(if (optional == null) "$label ID" else "$label ID (optional)", value, limit = 500) {
                val id = if (job && it.isNotBlank()) "$owner|$it" else it
                var next = tile.change(key to id.ifBlank { null }, nameKey to null)
                if (kind == "project") next = next.change("projectId" to null)
                update(next, null)
            }
            if (tile[key].isNotBlank()) QuickField("$label name", tile[nameKey]) { name ->
                update(tile.change(nameKey to name.ifBlank { null }), if (kind == "project") null else name)
            }
            if (optional != null) Hint("Leave blank for ${optional.lowercase()}.")
        }
    }
}

@Composable
private fun RoutineSteps(session: QuickSession, tile: QuickTile, update: (QuickTile) -> Unit) {
    val steps = tile.steps
    fun replace(list: List<JSONObject>) = update(tile.change("steps" to list.array()))
    SectionTitle("Steps · ${steps.size}/$MAX_STEPS")
    Hint("Check every step, then choose each draft or page yourself. Keep any Open step last.")
    for ((index, step) in steps.withIndex()) key(index, step.string("id")) {
        val item = QuickTile(step)
        Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerLow) {
            Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SectionTitle("${index + 1}. ${stepTitles[item.kind] ?: "Unknown step"}")
                Row {
                    ActionIcon("Move step ${index + 1} up", Icons.Rounded.ArrowUpward, enabled = index > 0) {
                        replace(steps.shift(index, index - 1))
                    }
                    ActionIcon("Move step ${index + 1} down", Icons.Rounded.ArrowDownward, enabled = index < steps.lastIndex) {
                        replace(steps.shift(index, index + 1))
                    }
                    ActionIcon("Remove step ${index + 1}", Icons.Rounded.DeleteOutline) {
                        replace(steps.filterIndexed { i, _ -> i != index })
                    }
                }
                if (item.kind in stepTitles) TargetFields(session, item, step = true) { next, _ ->
                    replace(steps.toMutableList().apply { set(index, next.data) })
                } else Hint("Remove this unsupported step before saving.", error = true)
            }
        }
    }
    if (steps.size < MAX_STEPS) Choice("Add step", "", stepTitles) { kind ->
        val profile = session.scope.preferred.takeIf { it.isNotEmpty() && (kind in botRequired || kind == "run-job") }
        val step = obj(
            "kind" to kind, "id" to newId(), "bot" to profile, "botName" to profile?.let(session.scope::label),
            "command" to "/status".takeIf { kind == "slash-command" }
        )
        replace(steps + step)
    }
}
