package com.hqbot.android.cloud

import org.json.JSONArray
import org.json.JSONObject

internal enum class Change(val action: String, val title: String, val warning: String, val paid: Boolean = false) {
    Create("create", "Create agent", "This creates a hosted machine. Compute and storage can incur charges.", true),
    Start("start", "Start agent", "Running this machine resumes compute charges.", true),
    Stop("stop", "Stop agent", "Active work will stop. Stored chats and files stay on the machine and storage can still cost money."),
    Restart("restart", "Restart agent", "Active work will stop and the dashboard will disconnect while Hermes restarts.", true),
    Rename("rename", "Rename agent", "Everyone with access will see the new name. Saved gateway labels on this device stay the same."),
    Resize("resize", "Change compute", "A different size can change your bill. A running machine may restart.", true),
    Grow("grow_disk", "Grow storage", "This permanently increases storage. A larger disk can cost more even while stopped.", true),
    Update("update_image", "Update Hermes", "Hermes will restart to apply the update. Active work may be interrupted.", true),
    Relay("set_feature", "Team Gateway", "This affects everyone using the linked channels. Incoming activity can wake this machine.", true),
    SetVariable("update_env", "Set variable", "Hermes restarts to apply this variable. A previous value with this name will be replaced.", true),
    RemoveVariable("update_env", "Remove variable", "Hermes restarts without this variable. Its previous value cannot be recovered here.", true),
    Destroy("destroy", "Delete agent", "This permanently deletes this machine and its chats, memory, files, settings and jobs. This cannot be undone."),
    Wake("", "Wake and connect", "Signing into this sleeping dashboard can resume compute charges.", true),
    WakeDesktop("", "Wake and open Desktop", "Opening this sleeping desktop can resume compute charges.", true);

    val handoff get() = this == Wake || this == WakeDesktop
    val destructive get() = this in setOf(Stop, RemoveVariable, Destroy)
}

internal data class Field(
    val key: String,
    val label: String,
    val options: List<String> = emptyList(),
    val initial: String = "",
    val required: Boolean = true,
    val min: Int = 1,
    val max: Int = 64,
) {
    fun display(value: String) = when (key) {
        "region" -> regionName(value)
        "size", "tier" -> titleWord(value)
        "enabled" -> if (value == "true") "On" else "Off"
        "disk_gb", "diskGb", "volume_gb", "size_gb" -> "$value GB"
        else -> value
    }

    fun accepts(text: String): Boolean {
        if (text.isEmpty()) return !required
        return text.length in min..max && safeCloudText(text, max) == text &&
            (options.isEmpty() || text in options)
    }
}

internal data class Tool(
    val name: String,
    val key: String,
    val action: String,
    val idKey: String? = null,
) {
    fun params(agent: Agent? = null, extra: JSONObject = JSONObject()): JSONObject {
        checkCloud((agent == null) == (idKey == null), Issue.Changed)
        checkCloud(!extra.has(key) && (idKey == null || !extra.has(idKey)), Issue.InvalidField)
        val args = extra.put(key, action)
        if (agent != null && idKey != null) {
            args.put(idKey, if (idKey == "name") agent.name else agent.id)
        }
        return JSONObject().put("name", name).put("arguments", args)
    }

    fun usableFor(agent: Agent, directory: Directory): Boolean = idKey != "name" ||
        agent.named && directory.agents.count { it.name.equals(agent.name, true) } == 1
}

internal data class Form(val change: Change, val tool: Tool?, val fields: List<Field> = emptyList())

internal data class Catalog(
    val list: Tool,
    val detail: Tool?,
    val spend: Tool?,
    val team: Tool?,
    val forms: List<Form>,
)

/** Real Portal offers either a flat action enum or oneOf/anyOf with action constants. */
private data class Branch(
    val tool: String,
    val key: String,
    val action: String,
    val props: Map<String, JSONObject>,
    val required: Set<String>,
) {
    private val targetKey: String? get() {
        val ids = listOf("id", "agent_id", "agentId", "agent").filter { it in props }
        val candidate = ids.firstOrNull { it in required } ?: ids.firstOrNull() ?: "name"
        val field = props[candidate] ?: return null
        return candidate.takeIf { field.acceptsType("string") && !field.has("const") && !field.has("enum") &&
            (candidate != "name" || field.appliesTo(action)) }
    }

    fun endpoint(target: Boolean, handled: Set<String> = emptySet()): Tool? {
        val id = if (target) targetKey ?: return null else null
        if (required.any { it != key && it != id && it !in handled }) return null
        return Tool(tool, key, action, id)
    }

    fun form(change: Change): Form? {
        val fields = mutableListOf<Field>()
        val keys = mutableSetOf<String>()
        fun add(spec: Field) { keys.add(spec.key); fields.add(spec) }
        fun nameField(key: String): Field? {
            val spec = props[key]?.takeIf { it.acceptsType("string") } ?: return null
            if (spec.has("enum") || spec.has("const") || spec.has("pattern") || !spec.appliesTo(action)) return null
            if (spec.has("maxLength") && positiveInt(spec.opt("maxLength")) == null) return null
            val limit = (positiveInt(spec.opt("maxLength")) ?: 64).coerceAtMost(128)
            val minimum = positiveInt(spec.opt("minLength")) ?: 1
            if (minimum > limit) return null
            return Field(key, "Name", min = minimum, max = limit)
        }
        fun offered(key: String, label: String, required: Boolean): Field? {
            val spec = props[key]?.takeIf { it.acceptsType("string") } ?: return null
            if (!spec.appliesTo(action) || spec.has("const")) return null
            val note = (spec.opt("description") as? String).orEmpty().take(2048)
            val examples = if (!spec.has("enum") && key in setOf("size", "tier")) {
                Regex("""'([A-Za-z0-9_-]{1,64})'\s*\(([^)]{1,100})\)""").findAll(note)
                    .map { it.groupValues[1] to it.groupValues[2] }.distinctBy { it.first }.toList()
                    .takeIf { it.size >= 2 }.orEmpty()
            } else emptyList()
            val options = if (spec.has("enum")) spec.tokens("enum") else examples.map { it.first }
            if (options.isEmpty() || options.any { !it.matches(Regex("[A-Za-z0-9._-]{1,64}")) }) return null
            val fallback = (spec.opt("default") as? String)
                ?: examples.firstOrNull { it.second.contains("default", true) }?.first
                ?: Regex("""(?i)\bdefaults? (?:to|is) '?([a-z0-9_-]+)""").find(note)?.groupValues?.get(1)
            val initial = fallback?.takeIf { it in options }.orEmpty()
            return Field(key, label, options, initial, required)
        }

        when (change) {
            Change.Create -> {
                add(nameField("name") ?: return null)
                val sizeKey = listOf("size", "tier").firstOrNull { props[it]?.appliesTo(action) == true }
                if (sizeKey != null) add(offered(sizeKey, "Size", true) ?: return null)
                if ("region" in props) {
                    val region = offered("region", "Region", "region" in required)
                    if (region != null) add(region)
                }
                // Never send a backend, model, image, extra permissions or an environment on create.
            }
            Change.Rename -> {
                val key = if ("new_name" in props) "new_name" else "name"
                if (key == targetKey) return null
                add(nameField(key) ?: return null)
            }
            Change.Resize -> add(offered("size", "New size", true)?.copy(initial = "") ?: return null)
            Change.Grow -> {
                val key = listOf("disk_gb", "diskGb", "volume_gb", "size_gb").firstOrNull { it in props } ?: return null
                val spec = props.getValue(key)
                if (!spec.appliesTo(action) || spec.has("const") ||
                    !spec.acceptsType("integer") && !spec.acceptsType("number")) return null
                val options = spec.optJSONArray("enum")?.members(100)?.mapNotNull(::positiveInt).orEmpty()
                if (spec.has("enum") && (options.isEmpty() || options.size != spec.optJSONArray("enum")?.length())) return null
                val min = maxOf(positiveInt(spec.opt("minimum")) ?: 1, (positiveInt(spec.opt("exclusiveMinimum")) ?: 0) + 1)
                val max = (spec.opt("maximum") as? Number)?.toDouble()?.coerceAtMost(10_000_000.0)?.toInt() ?: 10_000_000
                // Store the numeric constraints here. The UI only ever gets verified offers in range.
                add(Field(key, "New storage", options.map { it.toString() }, min = min, max = max))
            }
            Change.Relay -> {
                val feature = props["feature_key"] ?: return null
                val enabled = props["enabled"] ?: return null
                if (!feature.acceptsType("string") || !enabled.acceptsType("boolean") ||
                    !enabled.appliesTo(action) || !feature.appliesTo(action) || enabled.has("enum") || enabled.has("const")) return null
                if (feature.has("enum") && "relay" !in feature.tokens("enum")) return null
                if (feature.has("const") && feature.opt("const") != "relay") return null
                keys.add("feature_key")
                add(Field("enabled", "Team Gateway", listOf("true", "false")))
            }
            Change.SetVariable, Change.RemoveVariable -> {
                if (change == Change.SetVariable) {
                    val env = props["env"] ?: return null
                    if (!env.appliesTo(action) || !env.acceptsType("object") || env.opt("additionalProperties") == false ||
                        env.optJSONObject("additionalProperties")?.acceptsType("string") == false) return null
                    keys.add("env")
                } else {
                    val names = props["deleted_keys"] ?: return null
                    if (!names.appliesTo(action) || !names.acceptsType("array") ||
                        names.optJSONObject("items")?.acceptsType("string") == false) return null
                    keys.add("deleted_keys")
                }
                fields.add(Field("variable", "Variable name", max = 128))
            }
            Change.Update -> {
                val key = listOf("version", "image", "image_tag").firstOrNull { it in required }
                if (key != null) {
                    val field = offered(key, "Hermes image", true) ?: return null
                    if ("latest" !in field.options) return null
                    add(field.copy(options = listOf("latest"), initial = "latest"))
                }
            }
            Change.Start, Change.Stop, Change.Restart, Change.Destroy -> Unit
            Change.Wake, Change.WakeDesktop -> return null
        }
        return Form(change, endpoint(change != Change.Create, keys) ?: return null, fields)
    }
}

private fun JSONObject.tokens(key: String): List<String> {
    val array = optJSONArray(key) ?: return emptyList()
    val values = array.members(100)
    if (values.size != array.length() || values.any { it !is String || it != safeCloudText(it, 80) }) return emptyList()
    return values.filterIsInstance<String>().distinct()
}

private fun JSONObject.requirements(): Set<String>? {
    if (!has("required")) return emptySet()
    val array = optJSONArray("required") ?: return null
    val values = tokens("required").toSet()
    return values.takeIf { it.size == array.length() }
}

// In the flat schema, a property may explicitly name only one of several actions.
private val annotatedAction = Regex("""\baction\s*=\s*['"]([a-z_]+)['"]""", RegexOption.IGNORE_CASE)
private fun JSONObject.appliesTo(action: String): Boolean {
    val note = opt("description") as? String ?: return true
    if (note.length > 4096) return false
    val declared = annotatedAction.findAll(note).map { it.groupValues[1] }.toSet()
    return declared.isEmpty() || action in declared
}

private fun JSONObject.acceptsType(type: String): Boolean {
    if (listOf("allOf", "oneOf", "anyOf", "not", "if", "\$ref").any { has(it) }) return false
    return when (val found = opt("type")) {
        null -> true
        is String -> found == type
        is JSONArray -> found.members(8).filter { it != "null" } == listOf(type)
        else -> false
    }
}

private fun JSONObject.properties(): Map<String, JSONObject> {
    val props = optJSONObject("properties") ?: return emptyMap()
    checkCloud(props.length() <= 128)
    return props.keys().asSequence().associateWith { props.optJSONObject(it) ?: JSONObject().put("type", "unsupported") }
}

private fun branches(tool: String, schema: JSONObject): Map<String, Branch> {
    val shared = schema.properties()
    val requiredRoot = schema.requirements() ?: return emptyMap()
    val kinds = listOf("oneOf", "anyOf").filter { schema.has(it) }
    if (kinds.size > 1) return emptyMap()
    val unions = kinds.flatMap { schema.optJSONArray(it)?.members(64).orEmpty() }
    if (kinds.isNotEmpty() && unions.isEmpty()) return emptyMap()
    val found = mutableMapOf<String, Branch>()
    val ambiguous = mutableSetOf<String>()
    for (item in unions.ifEmpty { listOf(schema) }) {
        val branch = item as? JSONObject ?: continue
        if (listOf("allOf", "if", "not", "\$ref").any { schema.has(it) || branch.has(it) }) continue
        val props = shared + branch.properties()
        val key = listOf("action", "operation", "op", "command").singleOrNull { it in props } ?: continue
        val discriminator = props.getValue(key)
        if (!discriminator.acceptsType("string")) continue
        val exact = discriminator.opt("const") as? String
        val names = if (discriminator.has("const")) listOfNotNull(exact) else discriminator.tokens("enum")
        if (exact != null && discriminator.has("enum") && exact !in discriminator.tokens("enum")) continue
        val required = requiredRoot + (branch.requirements() ?: continue)
        if (required.any { it !in props }) continue
        for (name in names) {
            if (name in found) ambiguous.add(name)
            found[name] = Branch(tool, key, name, props, required)
        }
    }
    return found.filterKeys { it !in ambiguous }
}

internal fun parseCatalog(result: JSONObject): Catalog {
    val all = mutableMapOf<String, Map<String, Branch>>()
    val rows = result.optJSONArray("tools")?.members(256) ?: fail(Issue.Missing)
    for (item in rows) {
        val tool = item as? JSONObject ?: continue
        val name = tool.opt("name") as? String ?: continue
        if (name !in setOf("agents", "agent", "team_gateway")) continue
        checkCloud(name !in all, Issue.Missing)
        val schema = tool.optJSONObject("inputSchema") ?: continue
        all[name] = branches(name, schema)
    }
    val read = all["agents"] ?: fail(Issue.Missing)
    return Catalog(
        list = read["list"]?.endpoint(false) ?: fail(Issue.Missing),
        detail = read["status"]?.endpoint(true) ?: read["get"]?.endpoint(true),
        spend = read["cost_estimate"]?.endpoint(true),
        team = all["team_gateway"]?.get("status")?.endpoint(true),
        forms = Change.entries.mapNotNull { change -> all["agent"]?.get(change.action)?.form(change) },
    )
}
