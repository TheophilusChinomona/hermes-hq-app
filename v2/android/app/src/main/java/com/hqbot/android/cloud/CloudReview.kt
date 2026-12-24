package com.hqbot.android.cloud

import java.math.BigDecimal
import org.json.JSONArray
import org.json.JSONObject

/** A recovery marker for an already submitted create. Never contains arguments or consent. */
internal data class Provision(val name: String, val submitted: Long, val id: String? = null) {
    fun matches(agent: Agent): Boolean = if (id != null) id == agent.id else name.equals(agent.name, true)
    fun live(now: Long): Boolean = now < submitted + 3_600_000L
    override fun toString() = "Provision"
}

internal data class CloudView(
    val login: String,
    val directory: Directory,
    val catalog: Catalog,
    val selectedId: String? = null,
    val provision: Provision? = null,
) {
    val selected get() = directory.agent(selectedId)
    override fun toString() = "CloudView(${directory.agents.size})"
}

private val confidentialName = Regex(
    """(?i)(?:token|secret|password|passwd|passphrase|credential|key|cookie|auth|session|bearer|login|private)""",
)

/** Secret entry is delegated to the Portal. The final value never enters a form draft or a preview. */
internal fun canSetName(name: String): Boolean = variableName.matches(name) && !confidentialName.containsMatchIn(name)

internal fun safeVariable(value: String): Boolean =
    safeCloudText(value, 256) == value && value.none { it == '=' || it == '@' } && value.isNotBlank()

internal fun CloudView.forms(): List<Form> {
    if (directory.stale || !directory.signedIn) return emptyList()
    val agent = selected
    if (selectedId != null && agent == null) return emptyList()
    if (agent == null) return catalog.forms.filter { it.change == Change.Create && provision == null }
    if (agent.pending || agent.state == MachineState.Deleted || agent.state == MachineState.Unknown) return emptyList()
    val up = agent.state == MachineState.Running || agent.sleeping
    val forms = catalog.forms.mapNotNull { form ->
        if (form.tool?.usableFor(agent, directory) != true) return@mapNotNull null
        if (agent.state == MachineState.Failed && form.change !in setOf(Change.Destroy, Change.Rename)) return@mapNotNull null
        val field = form.fields.firstOrNull()
        when (form.change) {
            Change.Create, Change.Wake, Change.WakeDesktop -> null
            Change.Start -> form.takeIf { agent.state == MachineState.Stopped }
            Change.Stop, Change.Restart -> form.takeIf { up }
            Change.Rename -> field?.let { form.copy(fields = listOf(it.copy(initial = agent.name.takeIf { agent.named }.orEmpty()))) }
            Change.Update -> form.takeUnless { agent.canUpdate == false || agent.updateAvailable == false }
            Change.Resize -> {
                if (agent.canResize == false || field == null || agent.size == null) return@mapNotNull null
                val other = field.options.filterNot { it.equals(agent.size, true) }
                if (other.isEmpty()) null else form.copy(fields = listOf(field.copy(options = other)))
            }
            Change.Grow -> {
                val current = agent.disk ?: return@mapNotNull null
                if (agent.canGrow == false || field == null) return@mapNotNull null
                val schema = field.options.mapNotNull { it.toIntOrNull() }
                val sizes = agent.diskOffers.ifEmpty { schema }
                    .filter { it > current && it in field.min..field.max && (schema.isEmpty() || it in schema) }
                    .distinct().sorted()
                if (sizes.isEmpty()) null else form.copy(fields = listOf(
                    field.copy(options = sizes.map { it.toString() }, min = 1, max = 10),
                ))
            }
            Change.Relay -> {
                val team = agent.team ?: return@mapNotNull null
                val target = (!team.enabled).toString()
                field?.let { form.copy(fields = listOf(it.copy(initial = target, options = listOf(target)))) }
            }
            Change.RemoveVariable -> if (agent.envNames.isEmpty()) null else
                field?.let { form.copy(fields = listOf(it.copy(options = agent.envNames))) }
            Change.SetVariable -> form
            Change.Destroy -> form.takeIf { agent.named }
        }
    }
    return if (agent.sleeping && agent.ready) {
        listOf(Form(Change.Wake, null), Form(Change.WakeDesktop, null)) + forms
    } else forms
}

internal data class Preview(
    val login: String,
    val scope: AccountScope,
    val organization: String?,
    val balance: BigDecimal?,
    val agent: Agent?,
    val form: Form,
    val values: Map<String, String>,
) {
    val change get() = form.change
    val name get() = agent?.name ?: values.getValue("name")
    val proposedSize get() = values["size"] ?: values["tier"]
    val paid get() = change.paid
    val requiresName get() = change == Change.Destroy
    val requiresValue get() = change == Change.SetVariable

    fun approved(paidChecked: Boolean, deletionName: String, variableValue: String): Boolean =
        (!paid || paidChecked) && (!requiresName || deletionName == name) &&
            (if (requiresValue) safeVariable(variableValue) else variableValue.isEmpty())

    /** Called only after a fresh read, never exposed to Compose or written into the vault. */
    fun arguments(variableValue: String): JSONObject {
        val args = JSONObject()
        when (change) {
            Change.Grow -> {
                val entry = values.entries.single()
                args.put(entry.key, entry.value.toInt())
            }
            Change.Relay -> args.put("feature_key", "relay").put("enabled", values.getValue("enabled").toBooleanStrict())
            Change.SetVariable -> {
                checkCloud(safeVariable(variableValue) && canSetName(values.getValue("variable")), Issue.InvalidField)
                args.put("env", JSONObject().put(values.getValue("variable"), variableValue))
            }
            Change.RemoveVariable -> args.put("deleted_keys", JSONArray().put(values.getValue("variable")))
            Change.Wake, Change.WakeDesktop -> fail(Issue.Missing)
            else -> values.forEach { (key, text) -> args.put(key, text) }
        }
        return args
    }
    override fun toString() = "Preview($change)"
}

internal fun CloudView.preview(change: Change, input: Map<String, String>): Preview {
    val form = forms().singleOrNull { it.change == change } ?: fail(Issue.Missing)
    checkCloud(input.keys.all { key -> form.fields.any { it.key == key } }, Issue.InvalidField)
    val cleaned = linkedMapOf<String, String>()
    for (field in form.fields) {
        val raw = input[field.key] ?: field.initial
        val value = raw.trim()
        checkCloud(field.accepts(value), Issue.InvalidField)
        if (value.isNotEmpty()) cleaned[field.key] = value
    }
    when (change) {
        Change.Create, Change.Rename -> {
            val name = cleaned["name"] ?: cleaned["new_name"] ?: fail(Issue.InvalidField)
            checkCloud(directory.agents.none { it.name.equals(name, true) }, Issue.Duplicate)
        }
        Change.SetVariable -> checkCloud(canSetName(cleaned.getValue("variable")), Issue.InvalidField)
        Change.RemoveVariable -> checkCloud(selected?.envNames?.contains(cleaned.getValue("variable")) == true, Issue.InvalidField)
        else -> Unit
    }
    return Preview(login, directory.scope, directory.organization, directory.balance, selected, form, cleaned)
}

/** Consent is local to one foreground page, single use and short-lived. No process restoration. */
internal class Review(val preview: Preview, val made: Long) {
    private var used = false
    fun current(now: Long) = !used && now - made in 0L until 120_000L

    @Synchronized
    fun take(now: Long, paidChecked: Boolean, deletionName: String, variableValue: String): Preview {
        val valid = current(now)
        used = true
        checkCloud(valid, Issue.Expired)
        checkCloud(preview.approved(paidChecked, deletionName, variableValue), Issue.Approval)
        return preview
    }

    fun recheck(fresh: CloudView, now: Long) {
        checkCloud(used && now - made in 0L until 120_000L, Issue.Expired)
        val checked = try {
            // Keep an explicit "Use Portal default" empty through revalidation.
            val submitted = preview.form.fields.associate { it.key to preview.values[it.key].orEmpty() }
            fresh.preview(preview.change, submitted)
        } catch (_: CloudFailure) {
            fail(Issue.Changed)
        }
        checkCloud(checked == preview, Issue.Changed)
    }
}
