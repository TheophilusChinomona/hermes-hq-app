package com.hqbot.android.quick

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import com.hqbot.android.FavoriteRowHost
import com.hqbot.android.LocalFavoriteRows
import com.hqbot.android.RoutineStep
import com.hqbot.android.openRoutineChat
import com.hqbot.android.verify
import com.hqbot.android.question
import com.hqbot.android.webLocation
import com.hqbot.android.external
import androidx.compose.ui.platform.LocalContext

@Composable
internal fun ReviewPanel(session: QuickSession, screen: QuickScreen.Review) {
    val nav = session.nav
    val tile = screen.tile
    val board = session.board
    val scope = session.scope
    val routine = tile.kind == "routine"
    val host = LocalFavoriteRows.current
    var retry by remember { mutableIntStateOf(0) }
    val values = remember { mutableStateMapOf<String, String>() }
    val position = board.reviewPosition(tile)
    var plan by remember { mutableStateOf<ReviewPlan?>(null) }
    var checking by remember { mutableStateOf(0) }
    var pressed by remember(position) { mutableStateOf(false) }
    val valid = sameReview(tile, board, scope, screen.page, screen.template, session.feed)
    fun stillCurrent() = session.current() && nav.current == screen &&
        sameReview(tile, board, scope, screen.page, screen.template, session.feed)
    val latestCheck by rememberUpdatedState(newValue = { stillCurrent() })
    LaunchedEffect(screen, valid, scope, session.feed, position, retry, host?.version) {
        plan = null
        checking = 0
        val local = preflight(tile, scope, board.prompts, session.feed, screen.question,
            stillCurrent = { latestCheck() },
            onProgress = { index, _ ->
                checking = index
                if (scope.demo && routine) delay(140)
            })
        plan = host?.verify(tile, local, position) { latestCheck() } ?: local
    }

    PanelHeader(if (routine) "Review routine" else "Review action", nav::back)
    FormBody {
        Text(tile.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        val ready = plan
        when {
            !valid -> Hint("The action, prompt or target changed. Close and review the latest version.", error = true)
            ready == null -> {
                val total = if (routine) tile.steps.size.coerceAtLeast(1) else 1
                LinearProgressIndicator(progress = { checking.toFloat() / total }, modifier = Modifier.fillMaxWidth())
                Hint(if (routine) "Checking step $checking of $total…" else "Checking this action…")
            }
            ready.error != null -> {
                Hint(ready.error, error = true)
                OutlinedButton({ retry++ }, Modifier.testTag("quick.review.retry")) { Text("Check again") }
            }
            else -> {
                if (routine) {
                    Text("Review each step before continuing. You can stop here and return later.", style = MaterialTheme.typography.bodyMedium)
                    LinearProgressIndicator(progress = { position.toFloat() / ready.rows.size }, modifier = Modifier.fillMaxWidth())
                    Hint("$position of ${ready.rows.size} steps reviewed on this device.")
                    if (position > 0) {
                        OutlinedButton(onClick = {
                            if (stillCurrent()) {
                                session.commit(board.markReviewed(tile, 0))
                                values.clear()
                            }
                        }) { Text("Start review over") }
                    }
                } else if (ready.rows.firstOrNull()?.handoff is Handoff.Draft) {
                    Hint(if (!scope.demo && tile.kind in asks)
                        "You can add this question to your chat draft. When the Bot Chat is ready you can also send it separately."
                    else "Review in chat before sending. Your existing draft stays in the composer.")
                }
                if (tile.kind == "prompt" && tile["promptId"].isNotBlank() && screen.template != tile["message"]) {
                    Hint("This prompt changed. Review its current text below.")
                }
                val fields = ready.rows.drop(position).flatMap { it.fields }.distinct()
                FillFields(fields, values)
                val filled = ready.rows.drop(position).all { it.filled(values) != null }
                if (fields.isNotEmpty() && !filled) {
                    if (fields.any { values[it].isNullOrBlank() }) {
                        Hint("Fill each field before continuing. These values stay on this screen.")
                    } else Hint("Shorten your answers to keep each draft under the message limit.", error = true)
                }
                ready.rows.forEachIndexed { index, row ->
                    val done = index < position
                    val active = position == index
                    val next = row.filled(values)
                    Surface(shape = RoundedCornerShape(18.dp),
                        color = if (active) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainerLow) {
                        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            val heading = if (routine) "${index + 1}. ${row.title}" else row.title
                            Text(if (done) "$heading · " + board.reviewResult(tile, index).title else heading, style = MaterialTheme.typography.titleMedium)
                            Text(row.note, style = MaterialTheme.typography.bodyMedium)
                            if (!done) {
                                when (val preview = next ?: row.handoff) {
                                    is Handoff.Draft -> if (preview.text.isNotBlank()) Text(preview.text)
                                    is Handoff.Address -> Text(preview.text)
                                    is Handoff.Destination -> Unit
                                }
                            }
                            if (active && next is Handoff.Address && !scope.demo) {
                                val address = webLocation(next.text)
                                val context = LocalContext.current
                                if (address == null) Hint("Change this link to an HTTPS address before opening it.")
                                else Button(
                                    enabled = !pressed && filled && host != null && host.model.inForeground,
                                    modifier = Modifier.testTag("quick.review.link"),
                                    onClick = {
                                        if (pressed || !stillCurrent() || host == null || !host.model.inForeground ||
                                            host.model.api !== host.api || host.model.nav.page != "quick-actions" ||
                                            host.model.account?.key != scope.account || host.model.switching ||
                                            host.model.credentialsForm || webLocation(tile["url"]) != address) return@Button
                                        pressed = true
                                        if (external(context, address)) nav.pop()
                                        else {
                                            pressed = false
                                            nav.error = "No browser could open this link."
                                        }
                                    }
                                ) { Text("Open in browser") }
                            }
                            if (active && row.handoff !is Handoff.Address) {
                                val target = if (routine) QuickTile(tile.steps[index]) else tile
                                val step = if (routine && host != null) RoutineStep(host.api, tile, index) else null
                                val job = row.job
                                if (host != null && job != null && job.runnable && !scope.demo) {
                                    FilledTonalButton(onClick = {
                                        if (host.review == null && host.enabled(job) && stillCurrent())
                                            host.review = FavoriteRowHost.Review(job, { latestCheck() && position == index }, step)
                                    }, enabled = !pressed && filled && host.enabled(job),
                                        modifier = Modifier.testTag("quick.review.job")) { Text("Review run") }
                                }
                                if (host != null && (target.kind in asks || target.kind in setOf("send", "prompt")) &&
                                    next is Handoff.Draft && !scope.demo) {
                                    val request = host.question(target, next.text, step) { confirmed ->
                                        if (!confirmed) pressed = false
                                    }
                                    var address by remember(screen, host, index) { mutableStateOf<String?>(null) }
                                    LaunchedEffect(request?.target?.key) {
                                        if (address == null) address = request?.target?.key
                                    }
                                    if (request != null && request.target.key == address) {
                                        Text(if (target.kind in asks)
                                            "Send just this question to " + scope.recipient(next.profile) +
                                            " in Bot Chat. Read the answer here and keep your draft unchanged."
                                            else "Send this message to " + scope.recipient(next.profile) +
                                                " in Bot Chat. Your existing draft stays in the composer.",
                                            style = MaterialTheme.typography.bodyMedium)
                                        FilledTonalButton(
                                            modifier = Modifier.testTag("quick.ask.send"),
                                            enabled = !pressed && filled,
                                            onClick = {
                                                if (pressed || !stillCurrent()) return@FilledTonalButton
                                                pressed = true
                                                if (host.model.askHere(request)) {
                                                    nav.inputs.remove(tile.askKey)
                                                    nav.replies.remove(tile.askKey)
                                                    nav.dismissed.remove(tile.askKey)
                                                    if (!routine) nav.pop()
                                                } else {
                                                    pressed = false
                                                    nav.error = "Bot Chat changed. Review this question again."
                                                }
                                            }
                                        ) { Text("Send and stay here") }
                                    }
                                }
                                val button = when (val handoff = row.handoff) {
                                    is Handoff.Draft -> when (tile.kind) {
                                        "talk" -> "Open call options"
                                        "memo" -> "Open recorder"
                                        else -> if (handoff.text.isEmpty()) "Open chat" else "Open draft"
                                    }
                                    is Handoff.Destination -> "Open ${quickRoutes[handoff.id]}"
                                    is Handoff.Address -> ""
                                }
                                Button(
                                    modifier = Modifier.testTag("quick.review.open"),
                                    enabled = !pressed && filled && next != null && host?.applying != true,
                                    onClick = {
                                        if (pressed || !stillCurrent() || next == null) return@Button
                                        pressed = true
                                        if (step != null && host != null && next is Handoff.Draft) {
                                            if (!host.openRoutineChat(step, next)) {
                                                nav.error = "The Bot Chat changed. Check the routine again."
                                                pressed = false
                                            }
                                        } else {
                                            if (!routine) nav.pop()
                                            session.perform(target, next)
                                            if (routine && host != null && next is Handoff.Destination &&
                                                host.model.nav.page == next.id) step?.report(host.model, RoutineResult.Opened)
                                            else if (routine && host == null) session.commit(board.markReviewed(tile, index + 1))
                                            else if (routine) pressed = false
                                        }
                                    }
                                ) { Text(button) }
                            }
                        }
                    }
                }
                if (routine && position == ready.rows.size) {
                    Hint("Review complete. Check drafts and job status in their original screens.")
                }
            }
        }
        OutlinedButton(nav::back, modifier = Modifier.fillMaxWidth()) {
            Text(when {
                ready == null -> "Cancel checks"
                routine && position < ready.rows.size -> "Stop review"
                else -> "Close"
            })
        }
    }
}

@Composable
internal fun FillFields(names: List<String>, values: MutableMap<String, String>) {
    for (name in names) key(name) {
        QuickField(name, values[name].orEmpty(), limit = 1000) { values[name] = it }
    }
}
