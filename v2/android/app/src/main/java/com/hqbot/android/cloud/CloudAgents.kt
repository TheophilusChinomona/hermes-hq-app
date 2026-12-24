package com.hqbot.android.cloud

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
internal fun CloudWelcome(flow: CloudFlow, canBrowse: Boolean, explore: () -> Unit) {
    val demo = flow.owner.demo
    val signed = flow.login != null
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        CloudFace(72.dp)
        Text(if (signed) "Your Cloud account" else "Hermes, in the cloud",
            style = MaterialTheme.typography.headlineSmall, modifier = Modifier.semantics { heading() })
    }
    when {
        !flow.restored -> CloudAction("Check secure storage", onClick = flow::restore)
        signed -> {
            CloudNote(if (flow.issue == Issue.Access) "Your Cloud sign-in needs attention."
            else "Your Cloud sign-in is saved on this device. Load the latest agents and balance from Nous Portal.")
            flow.login?.provision?.let {
                CloudNote("You requested ${it.name}. Check progress before creating another machine.")
            }
            if (flow.issue == Issue.Changed) CloudAction("Check saved account", primary = true, onClick = flow::restore)
            else if (flow.issue != Issue.Access) CloudAction("Show my agents", primary = true) { flow.load() }
            if (canBrowse || demo) {
                CloudAction(if (flow.issue == Issue.Access) "Sign in again" else "Switch Cloud account",
                    primary = flow.issue == Issue.Access) { flow.signIn(other = true) }
            }
            CloudAction("Sign out of Hermes Cloud", onClick = flow::askSignOut)
        }
        demo -> {
            CloudNote("Try connecting, starting and creating fictional agents without leaving this device.")
            CloudAction("Sign in to the sample", primary = true) { flow.signIn(other = false) }
        }
        else -> {
            CloudGroup {
                CloudRow("Hosted by Nous", "Connect an existing agent or review a new machine before creating it.", Icons.Outlined.Cloud)
                CloudDivider()
                CloudRow("Separate sign-ins", "Sign in at portal.nousresearch.com to manage agents. Each dashboard has its own Nous sign-in.", Icons.Outlined.Lock)
                CloudDivider()
                CloudRow("Review costs first", "Running a machine and keeping its storage can use Nous credit.", Icons.Outlined.ReceiptLong)
            }
            if (flow.integrated && canBrowse) {
                CloudAction("Sign in with Nous", primary = true) { flow.signIn(other = false) }
                CloudNote("Use your browser to choose your Nous account. HQ saves the Cloud sign-in in secure storage on this device.")
            } else {
                CloudNote("Cloud sign-in needs secure storage and a browser. You can still explore the offline sample.")
            }
        }
    }
    if (!demo) {
        CloudGroup {
            if (canBrowse) {
                CloudRow("Open Nous Portal", external = true) { flow.external(CloudLink.Kind.Agents) }
                CloudDivider()
            }
            if (flow.supportsMachines) {
                CloudRow("Machines on this gateway", "Check the gateway’s separate Cloud login.", Icons.Outlined.Dns) { flow.showMachines() }
                CloudDivider()
            }
            CloudRow("Explore a sample workspace", "Fictional accounts and agents. Works offline with no charges.", Icons.Outlined.Science, onClick = explore)
        }
    }
}

@Composable
internal fun SignOutPage(flow: CloudFlow) {
    CloudNote(if (flow.owner.demo) "Leave this fictional account? You can sign in to the sample again."
    else "Remove this Cloud sign-in from this device? Running machines keep running. Browser sign-ins and saved dashboard connections stay in place.")
    CloudAction("Sign out of Hermes Cloud", primary = true, destructive = true, onClick = flow::signOut)
    CloudAction("Cancel", onClick = flow::back)
}

@Composable
private fun AccountGroup(flow: CloudFlow, view: CloudView, canBrowse: Boolean, accountActions: Boolean) {
    val directory = view.directory
    CloudGroup(if (flow.owner.demo) "Sample account" else "Nous Portal") {
        CloudFact("Organization", directory.organization ?: "Not reported")
        CloudFact("Current balance", directory.balance?.dollars() ?: "Not reported")
        if (canBrowse) {
            CloudDivider()
            CloudRow("Billing and spending", external = true) { flow.external(CloudLink.Kind.Billing) }
            CloudDivider()
            CloudRow("Agents and team settings", external = true) { flow.external(CloudLink.Kind.Agents) }
        }
        if (accountActions) {
            if (canBrowse || flow.owner.demo) {
                CloudDivider()
                CloudRow("Switch Cloud account",
                    if (flow.owner.demo) "Try the other fictional organization."
                    else "Choose another account in your browser. Check the organization after signing in.",
                    Icons.Outlined.SwitchAccount) { flow.signIn(other = true) }
            }
            CloudDivider()
            CloudRow("Sign out of Hermes Cloud", destructive = true, onClick = flow::askSignOut)
        }
    }
}

@Composable
private fun CloudRestrictions(flow: CloudFlow, view: CloudView) {
    when {
        flow.refreshRequired -> CloudAction("Refresh before continuing", primary = true) { flow.load() }
        view.directory.stale -> CloudNote("This list is out of date. Refresh before managing or connecting to an agent.", error = true)
        flow.owner.readOnly -> CloudNote("This gateway is read-only.")
        !flow.owner.mayChange -> CloudNote("Preview only. Changes and wake requests are disabled on this device.")
    }
}

@Composable
internal fun AgentList(flow: CloudFlow, view: CloudView, canBrowse: Boolean, explore: () -> Unit) {
    val agents = view.directory.agents
    val demo = flow.owner.demo
    val create = view.forms().singleOrNull { it.change == Change.Create }
    CloudRestrictions(flow, view)
    view.provision?.let { pending ->
        CloudGroup("Provisioning") {
            val listed = agents.singleOrNull(pending::matches)
            CloudRow(pending.name, listed?.progress ?: "Waiting for Nous to list this agent. Closing this page won’t stop a request already sent.",
                Icons.Outlined.Cloud)
            CloudDivider()
            CloudRow("Check progress", icon = Icons.Outlined.Refresh) { flow.load(listed?.id) }
        }
    }
    if (demo && agents.isNotEmpty()) {
        CloudNote("Moss wakes on connection. Start Birch for a successful launch or Ember to see a failed start.")
    }
    if (agents.isEmpty()) {
        CloudGroup {
            CloudRow("No agents yet", "Choose an available size and region to review your first agent.", Icons.Outlined.Cloud)
        }
    } else {
        AgentRows(agents, flow.owner) { flow.load(it.id) }
    }
    if (!flow.owner.readOnly && !flow.refreshRequired && !view.directory.stale) {
        if (create != null) {
            CloudAction("Create agent", primary = agents.isEmpty()) { flow.edit(create) }
        } else if (view.provision == null) CloudNote("Nous Portal hasn’t offered an in-app creation form for this account.")
    }
    AccountGroup(flow, view, canBrowse, accountActions = true)
    if (!demo) {
        CloudGroup {
            if (flow.supportsMachines) {
                CloudRow("Machines on this gateway", "Separate from your Nous Portal account.", Icons.Outlined.Dns) { flow.showMachines() }
                CloudDivider()
            }
            CloudRow("Explore a sample workspace", "Try changes offline.", Icons.Outlined.Science, onClick = explore)
        }
    }
}

@Composable
private fun AgentRows(agents: List<Agent>, owner: CloudOwner?, select: ((Agent) -> Unit)? = null) {
    var query by remember { mutableStateOf("") }
    var limit by remember(query) { mutableIntStateOf(25) }
    if (agents.size > 6) {
        OutlinedTextField(query, { query = it.take(80) }, label = { Text("Find an agent") },
            singleLine = true, shape = RoundedCornerShape(9.dp), modifier = Modifier.fillMaxWidth())
    }
    val matches = agents.filter { query.isBlank() || it.name.contains(query.trim(), ignoreCase = true) }
    CloudGroup(if (owner == null) "Machines" else "Your agents") {
        if (matches.isEmpty()) CloudRow("No matching agents", "Try another name.")
        matches.take(limit).forEachIndexed { index, agent ->
            if (index != 0) CloudDivider()
            val current = agent.address != null && dashboard(owner?.currentGateway) == agent.address
            val saved = agent.address != null && owner?.savedGateways?.any { dashboard(it) == agent.address } == true
            val detail = listOfNotNull(
                agent.statusLine, when {
                    current -> "Current gateway"
                    saved -> "Saved gateway"
                    else -> null
                }, agent.spend.line,
            ).joinToString("\n")
            CloudRow(agent.name, detail, face = agent.id.hashCode(), isSelected = current,
                onClick = if (select != null) ({ select(agent) }) else null)
        }
        if (matches.size > limit) {
            CloudDivider()
            CloudRow("Show more agents", "Showing $limit of ${matches.size}") { limit += 25 }
        }
    }
}

@Composable
internal fun MachineList(flow: CloudFlow, directory: Directory) {
    CloudNote("These machines belong to the Cloud login on your current gateway. Sign in to Nous Portal separately to manage hosted agents.")
    when {
        !directory.signedIn -> CloudNote("This gateway isn’t signed in to Hermes Cloud.")
        directory.stale -> CloudNote("Last known machines. Refresh to check their current status.", error = true)
        directory.agents.isEmpty() -> CloudNote("This gateway has no Cloud machines.")
    }
    if (directory.signedIn) {
        if (directory.organization != null || directory.balance != null) {
            CloudGroup("Gateway account") {
                CloudFact("Organization", directory.organization)
                CloudFact("Balance", directory.balance?.dollars())
            }
        }
        if (directory.agents.isNotEmpty()) AgentRows(directory.agents, null)
    }
    CloudAction("Refresh machines") { flow.showMachines(directory.signedIn && directory.scope.account != null) }
}

@Composable
internal fun AgentDetails(flow: CloudFlow, view: CloudView, agent: Agent, canBrowse: Boolean, canConnect: Boolean) {
    val owner = flow.owner
    val current = agent.address != null && dashboard(owner.currentGateway) == agent.address
    val saved = current || agent.address != null && owner.savedGateways.any { dashboard(it) == agent.address }
    val accessible = !owner.readOnly && !view.directory.stale && !flow.refreshRequired
    CloudRestrictions(flow, view)
    CloudGroup {
        CloudRow(agent.name, agent.statusLine, face = agent.id.hashCode())
        CloudFact("Organization", agent.organization ?: view.directory.organization)
        CloudFact("Dashboard health", agent.health.title)
        CloudFact("Address", if (owner.demo) "Sample dashboard on this device" else agent.address)
        CloudFact("Connection", if (current) "Current gateway" else if (saved) "Saved gateway" else null)
        CloudFact("Resources", agent.resources)
        CloudFact("Hermes", listOfNotNull(agent.model, agent.version).joinToString(" · "))
        CloudFact("Scheduled deletion", agent.deletion)
    }
    agent.progress?.let { CloudNote(it, error = agent.state == MachineState.Failed, announce = agent.pending) }
    if (agent.pending || agent.state == MachineState.Running && !agent.ready) {
        CloudAction("Check progress", primary = true) { flow.load(agent.id) }
    }
    if (agent.ready && accessible) {
        val connect = when {
            agent.sleeping -> "Review wake and connect"
            saved -> "Open in HQ"
            else -> "Connect to HQ"
        }
        if (canConnect) CloudAction(connect, primary = true) { flow.connect(false) }
        if (canBrowse || owner.demo) CloudAction(if (agent.sleeping) "Review wake and open Desktop" else "Open hosted Desktop") {
            flow.connect(true)
        }
        if (!owner.demo) CloudNote("HQ and the hosted Desktop each use their own Nous sign-in. Check the address before continuing.")
    }
    CloudGroup("Estimated spend") {
        CloudFact("So far", agent.spend.spent?.dollars())
        CloudFact("Per day", agent.spend.daily?.dollars())
        CloudFact("Per month", agent.spend.monthly?.dollars())
        if (agent.spend.line == null) CloudRow("No current estimate reported")
    }
    if (agent.team != null || agent.envNames.isNotEmpty()) {
        CloudGroup("Agent settings") {
            agent.team?.let { team ->
                CloudFact("Team Gateway", (listOf(if (team.enabled) "On" else "Off") + team.platforms).joinToString(" · "))
            }
            CloudFact("Environment variables", agent.envNames.joinToString(", "))
        }
    }
    if (accessible) {
        val forms = view.forms().filterNot { it.change.handoff }
        if (forms.isNotEmpty()) {
            CloudGroup("Manage agent") {
                forms.forEachIndexed { index, form ->
                    if (index > 0) CloudDivider()
                    val change = form.change
                    val icon = when (change) {
                        Change.Start -> Icons.Outlined.PowerSettingsNew
                        Change.Stop -> Icons.Outlined.StopCircle
                        Change.Restart -> Icons.Outlined.RestartAlt
                        Change.Rename -> Icons.Outlined.Edit
                        Change.Resize -> Icons.Outlined.Memory
                        Change.Grow -> Icons.Outlined.Storage
                        Change.Update -> Icons.Outlined.SystemUpdateAlt
                        Change.Relay -> Icons.Outlined.Groups
                        Change.SetVariable, Change.RemoveVariable -> Icons.Outlined.Tune
                        Change.Destroy -> Icons.Outlined.DeleteOutline
                        else -> Icons.Outlined.Cloud
                    }
                    val caption = when (change) {
                        Change.Start -> if (owner.demo && agent.id == "ember") "Simulate a failed start" else "Review running costs"
                        Change.Relay -> if (agent.team?.enabled == true) "Review turning off" else "Review turning on"
                        Change.Grow -> "Storage can only grow"
                        Change.Update -> if (agent.updateAvailable == true) "Update available" else "Restarts Hermes"
                        else -> null
                    }
                    CloudRow(change.title, caption, icon, destructive = change == Change.Destroy) { flow.edit(form) }
                }
            }
        }
        if (agent.canGrow != false && view.catalog.forms.any { it.change == Change.Grow } &&
            forms.none { it.change == Change.Grow } && !agent.pending) {
            CloudNote("No larger storage size was reported for this machine.")
        }
    }
    AccountGroup(flow, view, canBrowse, accountActions = false)
}
