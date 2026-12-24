package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hqbot.android.services.KnowledgePlugin
import com.hqbot.android.services.ServiceProblem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch

internal enum class KnowledgeNeed {
    PLUGIN, PROGRAM, DATABASE;

    fun guidance(readOnly: Boolean): String = when {
        readOnly -> when (this) {
            PLUGIN -> "Read-only · Ask the gateway owner to install or enable the HQ GBrain plugin for this Bot."
            PROGRAM -> "Read-only · Ask the gateway owner to install GBrain and initialize its database for this Bot."
            DATABASE -> "Read-only · Ask the gateway owner to check the database and finish setup for this Bot."
        }
        this == PROGRAM -> "The HQ plugin is responding. Install GBrain on the computer running Hermes and initialize its database for this Bot."
        this == DATABASE -> "Check the GBrain database on the computer running Hermes. Finish initialization for this Bot and check again."
        else -> "Check the HQ GBrain plugin for this Bot. GBrain also needs a working database on the computer running Hermes."
    }
}

@Composable internal fun KnowledgeSetup(
    api: HqApi, need: KnowledgeNeed, readOnly: Boolean, current: () -> Boolean, retry: () -> Unit,
) = key(api, need, readOnly) {
    val active by rememberUpdatedState(current)
    val plugin = remember { KnowledgePlugin(api) { active() && !readOnly } }
    val scope = rememberCoroutineScope()
    var review by remember { mutableStateOf<KnowledgePlugin.Review?>(null) }
    var confirm by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf(false) }
    fun run(action: suspend () -> Unit) {
        if (readOnly || pending || submitted || !active()) return
        pending = true
        message = ""
        scope.launch {
            try {
                action()
            } catch (e: Exception) {
                if (e is CancellationException && e !is TimeoutCancellationException) throw e
                message = when {
                    e is ServiceProblem -> e.words
                    submitted -> "Couldn’t verify setup. Check this Bot’s status before trying another change."
                    else -> e.notice()
                }
            } finally { pending = false }
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("GBrain isn’t ready", style = MaterialTheme.typography.headlineSmall)
        Text(need.guidance(readOnly))
        val proposal = review
        if (!readOnly && need == KnowledgeNeed.PLUGIN && !submitted) {
            when {
                proposal == null -> Button({
                    run { review = plugin.inspect() }
                }, enabled = !pending) { Text("Check plugin") }
                proposal.enabled -> Text("The plugin is enabled. Check its dependencies or restart the gateway, then try again.")
                else -> {
                    Text(proposal.description)
                    Button({ confirm = true }, enabled = !pending) { Text("Review setup") }
                }
            }
        }
        if (pending) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (message.isNotBlank()) Text(message)
        OutlinedButton(retry, enabled = !pending) { Text(if (submitted) "Check status" else "Retry") }
        if (proposal != null && confirm && !readOnly && active()) {
            Confirm(proposal.action + "?", proposal.description, proposal.action, { confirm = false }) {
                confirm = false
                run {
                    submitted = true
                    review = null
                    message = proposal.apply()
                }
            }
        }
    }
}
