package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.projects.ProjectSummary
import com.hqbot.android.projects.readListing
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** This is a view of already visible threads. A folder match never changes a thread's owner. */
internal data class DrawerProject(
    val key: String,
    val owner: String,
    val id: String,
    val title: String,
    val members: List<ThreadRef>,
    val botCount: Int,
) {
    val shared get() = botCount > 1
    val summary get() = members.size.toString() + (if (members.size == 1) " chat" else " chats") +
        (if (shared) " · $botCount bots" else "")
}

// A saved id belongs to a single profile. For cross-Bot placement require an
// explicit project root. Never join by name, id, basename or a substring of a path.
private fun String.projectRoot(): String? {
    val path = trimEnd('/')
    if (!path.startsWith('/') || path.startsWith("//") || path.any { it.isISOControl() }) return null
    return path.takeIf { it.drop(1).split('/').none { part -> part in listOf("", ".", "..") } }
}

internal fun drawerProjects(
    profile: String,
    roster: List<Bot>,
    threads: List<ThreadRef>,
    deleting: Set<String>,
    index: Map<String, List<ProjectSummary>>,
): List<DrawerProject> {
    val all = profile.isBlank()
    val owners = roster.associateBy(Bot::key)
    if (!all && profile !in owners) return emptyList()
    val catalogs = owners.mapValues { (owner, _) -> index[owner].orEmpty().filter { it.profile == owner } }
    val groups = linkedMapOf<String, MutableList<ThreadRef>>()
    val projects = mutableMapOf<String, ProjectSummary>()
    val roots = mutableMapOf<String, String>()
    val eligible = threads.filter { it.profile in owners && !it.fresh && !it.archived && !it.hidden &&
        it.key !in deleting && it.planChat == null && it.sid != owners[it.profile]?.primaryChat }
        .distinctBy(ThreadRef::key).sortedByDescending(ThreadRef::updated)
    val folderRows = mutableMapOf<String, MutableList<ThreadRef>>()
    for (row in eligible) {
        val project = catalogs.getValue(row.profile).forChat(row)
        if (project?.archived == true) continue
        val cwd = row.cwd.projectRoot()
        val root = project?.folder?.projectRoot()
        if (cwd != null && (root == null || cwd == root)) folderRows.getOrPut(cwd) { mutableListOf() }.add(row)
        if (!all && row.profile != profile) continue
        val key = project?.let { threadKey(row.profile, "id/" + it.id) } ?: row.drawerProject() ?: continue
        groups.getOrPut(key) { mutableListOf() }.add(row)
        if (project != null) projects[key] = project
        if (root != null && cwd == root) roots[key] = root
    }
    // A project can belong to this Bot before it has any conversations.
    if (!all) for (project in catalogs.getValue(profile)) {
        if (project.archived) continue
        val key = threadKey(profile, "id/" + project.id)
        if (key !in groups) {
            projects[key] = project
            groups[key] = mutableListOf()
            project.folder.projectRoot()?.let { roots[key] = it }
        }
    }
    val uniqueRoots = roots.values.groupingBy { it }.eachCount()
    return groups.map { (key, direct) ->
        val project = projects[key]
        val first = direct.firstOrNull()
        val owner = project?.profile ?: first!!.profile
        val root = roots[key]?.takeIf { !all && uniqueRoots[it] == 1 }
        val others = if (root == null) emptyList() else folderRows[root].orEmpty().filter { it.profile != owner }
        val members = if (others.isEmpty()) direct else (direct + others).sortedByDescending(ThreadRef::updated)
        DrawerProject(key, owner, project?.id ?: first?.projectId.orEmpty(),
            project?.name ?: first?.project.orEmpty().ifBlank { "Project" }, members,
            others.map { it.profile }.distinct().size + 1)
    }
}

/** Keep the drawer's lightweight project tree separate from saved Projects preferences. */
@Composable
internal fun rememberDrawerIndex(m: HqModel, profile: String, load: Boolean): Map<String, List<ProjectSummary>> {
    val origin = m.api?.takeIf { load && profile.isNotBlank() && m.origin == null && m.online &&
        !it.demo && m.engine != Engine.OPENCLAW }
    var recent by remember(origin, profile) { mutableStateOf<List<ProjectSummary>?>(null) }
    LaunchedEffect(origin, profile) {
        if (origin == null) return@LaunchedEffect
        try {
            val target = m.profileGateway(origin, profile)
            val response = target.rpc("projects.tree", obj("preview_limit" to 3, "profile" to profile))
            val entries = withContext(Dispatchers.Default) {
                readListing(response, profile, tree = true).filterNot { it.home || it.auto }.map { it.summary() }
            }
            if (m.api === origin && m.currentGateway(target)) recent = entries
        } catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) { /* Legacy gateways can still display the scoped session labels. */ }
    }
    val known = m.projectIndex.toMap()
    val list = recent ?: return known
    val saved = known[profile].orEmpty().associateBy { it.id }
    return known + (profile to (list.map { row ->
        val prior = saved[row.id]
        if (prior == null) row else row.copy(archived = prior.archived || row.archived, keepChats = prior.keepChats)
    } + saved.values.filterNot { prior -> list.any { it.id == prior.id } }))
}

@Composable
internal fun DrawerProjectLine(project: DrawerProject, prefix: String, direct: Boolean, expanded: Boolean, onOpen: () -> Unit) {
    val note = prefix + project.summary
    val stack = prefix.isNotEmpty() || LocalDensity.current.fontScale > 1.15f
    Box(Modifier.testTag("drawer.project." + project.key)) {
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onOpen)
            .heightIn(min = 48.dp).padding(horizontal = 20.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            HqIcon("projects", 23.dp, tint = accent)
            Column(Modifier.weight(1f)) {
                Text(project.title, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                if (stack) Text(note, color = muted, style = MaterialTheme.typography.bodyMedium)
            }
            if (!stack) Text(note, color = muted, style = MaterialTheme.typography.bodyMedium)
            if (direct) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(18.dp), tint = muted)
            else Icon(if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                if (expanded) "Collapse" else "Expand", Modifier.size(20.dp), tint = muted)
        }
    }
}
