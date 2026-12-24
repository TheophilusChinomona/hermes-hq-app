package com.hqbot.android.services

import java.net.URI
import java.security.MessageDigest
import org.json.JSONObject

internal const val MODEL_OPTIONS = "/api/model/options?explicit_only=1"
internal const val MAIN_MODEL = "/api/model/info"
internal const val HELPERS = "/api/model/auxiliary"
internal const val SET_MODEL = "/api/model/set"
internal const val CUSTOM = "/api/providers/custom-endpoints"
internal const val OAUTH = "/api/providers/oauth"
internal const val POOL = "/api/credentials/pool"
internal const val CONFIG = "/api/config"
internal val rotations = linkedMapOf("fill_first" to "Use one until it runs out", "round_robin" to "Alternate evenly",
    "least_used" to "Least used first", "random" to "Random")
internal val endpointModes = linkedMapOf("" to "Automatic", "chat_completions" to "Chat Completions",
    "codex_responses" to "Codex Responses", "anthropic_messages" to "Anthropic Messages")

internal fun providerId(s: String) = Regex("[a-z0-9][a-z0-9_-]{0,99}").matches(s)
internal fun providerSlug(s: String) = Regex("[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}").matches(s)
internal fun modelId(s: String) = s.length <= 512 && safeId(s) && publicText(s, 512) == s && !s.contains("\${")
internal fun safeCredential(s: String) = s.isNotBlank() && s.length <= 8192 && s.none { it < ' ' }

internal data class OfferedModel(val id: String, val context: Int?, val reasoning: Boolean, val fast: Boolean)
internal data class ModelProvider(
    val slug: String, val name: String, val ready: Boolean, val current: Boolean, val auth: String, val key: String,
    val models: List<OfferedModel>, val editable: Boolean,
)
internal fun providersFrom(data: JSONObject): List<ModelProvider> = data.rows("providers", true).mapNotNull { row ->
    val slug = row.id("slug").takeIf(::providerSlug) ?: return@mapNotNull null
    val capabilities = row.nested("capabilities")
    val models = row.strings("models").filter(::modelId).distinct().map { id ->
        val info = capabilities.nested(id)
        OfferedModel(id, info.count("context_window")?.takeIf { it > 0 }, info.flag("reasoning"), info.flag("fast"))
    }
    ModelProvider(slug, row.text("name").ifEmpty { human(slug) }, row.flag("authenticated", models.isNotEmpty()),
        row.flag("is_current"), row.text("auth_type"), row.id("key_env").takeIf(::envName).orEmpty(), models,
        data.editable() && row.editable())
}.distinctBy { it.slug }
internal suspend fun ServiceGateway.modelCatalog() = providersFrom(request(MODEL_OPTIONS))
internal data class ModelAssignment(
    val provider: String, val model: String, val task: String = "", val endpoint: String = "", val editable: Boolean = true,
) {
    val follows get() = task.isNotEmpty() && provider in listOf("main", "auto", "")
    val summary get() = if (follows) "Follows the main model" else details(model, provider).ifEmpty { "Not set" }
}
internal fun assignment(row: JSONObject, task: String = ""): ModelAssignment {
    val base = row.raw("base_url")
    val endpoint = endpointAddress(base).orEmpty()
    val provider = row.id("provider")
    val model = row.id("model")
    return ModelAssignment(provider.takeIf(::providerSlug).orEmpty(), model.takeIf(::modelId).orEmpty(), task, endpoint,
        row.editable() && (base.isEmpty() || endpoint.isNotEmpty()) &&
            (provider.isBlank() || providerSlug(provider)) && (model.isEmpty() || modelId(model)))
}
internal suspend fun ServiceGateway.defaultModel() = assignment(request(MAIN_MODEL))
internal suspend fun ServiceGateway.auxiliary(): List<ModelAssignment> {
    val data = request(HELPERS)
    return data.rows("tasks", true).mapNotNull { row ->
        val task = row.id("task").takeIf { simpleName(it) && it != "__reset__" } ?: return@mapNotNull null
        val item = assignment(row, task)
        item.copy(editable = item.editable && data.editable())
    }.distinctBy { it.task }
}
internal data class ModelRequest(val before: ModelAssignment, val provider: String, val model: String)
internal class CostReview(val request: ModelRequest, val warning: String, val expires: Long) {
    var used = false
    fun approve(value: ModelRequest) {
        insist(request == value && !used && System.currentTimeMillis() < expires, "Review the model cost again.")
        used = true
    }
}
internal suspend fun ServiceGateway.changeModel(value: ModelRequest, consent: CostReview? = null): CostReview? {
    val before = value.before
    val task = before.task
    suspend fun current() = if (task.isEmpty()) defaultModel() else auxiliary().singleOrNull { it.task == task }
    val follow = task.isNotEmpty() && value.provider == "main" && value.model.isEmpty()
    if (!follow) {
        val provider = modelCatalog().singleOrNull { it.slug == value.provider } ?: problem(CHANGED)
        insist(provider.ready && provider.editable && modelId(value.model) &&
            (provider.models.isEmpty() || provider.models.any { it.id == value.model }), CHANGED)
    }
    insist(before.editable && before == current(), CHANGED)
    consent?.approve(value)
    val payload = obj("scope" to if (task.isEmpty()) "main" else "auxiliary", "task" to task.ifEmpty { null },
        "provider" to value.provider, "model" to value.model,
        "base_url" to before.endpoint.takeIf { value.provider == before.provider && it.isNotEmpty() },
        "confirm_expensive_model" to true.takeIf { consent != null })
    val reply = request(SET_MODEL, "POST", payload)
    if (reply.flag("confirm_required")) {
        return CostReview(value, reply.text("confirm_message").ifEmpty { "Hermes reports that this model may cost more." },
            System.currentTimeMillis() + 120_000L)
    }
    reply.accepted()
    val after = current()
    insist(if (follow) after?.follows == true else after != null && after.provider == value.provider && after.model == value.model, UNCONFIRMED)
    return null
}

internal data class PoolEntry(
    val provider: String, val id: String, val index: Int, val label: String, val status: String, val removable: Boolean,
)
internal fun poolsFrom(data: JSONObject): List<PoolEntry> = data.rows("providers", true).flatMap { group ->
    val provider = group.id("provider").takeIf(::providerId) ?: return@flatMap emptyList()
    group.rows("entries").map { row ->
        val id = row.id("id")
        val index = row.count("index") ?: 0
        PoolEntry(provider, id, index, row.text("label", 120), row.text("last_status", 60),
            id.isNotEmpty() && index > 0 && row.opt("index")?.toString() == index.toString() && row.id("source") == "manual" &&
                row.id("auth_type") == "api_key" && data.editable() && group.editable() && row.editable())
    }
}
internal suspend fun ServiceGateway.poolEntries() = poolsFrom(request(POOL))
internal suspend fun ServiceGateway.pool(provider: String) = poolEntries().filter { it.provider == provider }
internal suspend fun ServiceGateway.checkPool(provider: String, expected: List<PoolEntry>) {
    val data = request(POOL)
    val groups = data.rows("providers", true).filter { it.id("provider") == provider }
    insist(providerId(provider) && data.editable() && groups.size <= 1 && groups.all { it.editable() } &&
        poolsFrom(data).filter { it.provider == provider } == expected, CHANGED)
}
internal suspend fun ServiceGateway.removePoolEntry(row: PoolEntry) {
    val current = pool(row.provider)
    insist(row.removable && providerId(row.provider) && row.id.isNotEmpty() && row.index > 0 &&
        current.singleOrNull { it.index == row.index } == row && current.count { it.id == row.id } == 1, CHANGED)
    val result = request("$POOL/${segment(row.provider)}/${row.index}", "DELETE").accepted(true)
    insist(result.id("provider") == row.provider && pool(row.provider).none { it.id == row.id }, UNCONFIRMED)
}

internal data class SignInProvider(
    val id: String, val name: String, val connected: Boolean, val inherited: Boolean, val flow: String, val disconnect: Boolean,
    val split: Boolean, val detail: String, val hint: String, val manage: String, val sub: String, val revision: List<Byte>,
    val editable: Boolean,
) {
    val status get() = when { inherited -> "Inherited"; connected -> "Signed in"; else -> "Signed out" }
}
internal fun oauthFrom(data: JSONObject): List<SignInProvider> = data.rows("providers", true).mapNotNull { row ->
    val id = row.id("id").ifBlank { row.id("provider") }.takeIf(::providerId) ?: return@mapNotNull null
    val status = row.nested("status")
    val inherited = status.flag("inherited") || status.flag("inherited_from_default") || row.flag("inherited")
    val connected = row.flag("logged_in", row.flag("connected", status.flag("logged_in")))
    val flow = when (row.text("flow").lowercase()) {
        "pkce" -> "pkce"
        "device_code" -> "device_code"
        "external" -> if (row.nested("cli_login").opt("accounts") is Boolean) "cli_login" else "external"
        else -> "external"
    }
    val link = listOf(row.raw("connections_url"), row.raw("docs_url")).firstOrNull { httpsLink(it) != null }.orEmpty()
    val digest = MessageDigest.getInstance("SHA-256")
    for (key in listOf("sub", "email", "account", "token_preview")) {
        digest.update(status.raw(key).toByteArray())
        digest.update(0.toByte())
    }
    SignInProvider(id, row.text("name").ifEmpty { row.text("label").ifEmpty { human(id) } }, connected, inherited, flow,
        row.flag("disconnectable") && !inherited && connected, row.flag("split_sign_out"),
        details(row.text("subtitle"), status.text("account_tier")), row.text("disconnect_hint").ifEmpty { row.text("plan_notice") },
        link, status.id("sub"), digest.digest().toList(), row.editable() && data.editable() && row.id("completion") != "saved_model")
}.distinctBy { it.id }
internal suspend fun ServiceGateway.oauth() = oauthFrom(request(OAUTH))
internal suspend fun ServiceGateway.checkProvider(row: SignInProvider) {
    insist(row.editable && oauth().singleOrNull { it.id == row.id } == row, CHANGED)
}
internal class ProviderSession(val id: String, val url: String, val code: String, val expires: Long) {
    fun check() = insist(System.currentTimeMillis() < expires, "The sign-in expired. Cancel it and start again.")
}
internal fun providerSession(row: SignInProvider, data: JSONObject): ProviderSession {
    val ref = data.id("session_id")
    val url = listOf("auth_url", "verification_uri_complete", "verification_uri", "verification_url")
        .map { data.raw(it) }.firstOrNull { it.isNotBlank() }.orEmpty()
    insist(Regex("[a-zA-Z0-9_-]{1,256}").matches(ref) && (httpsLink(url) != null || url.isEmpty() && row.flow == "cli_login"),
        "Hermes didn’t return a valid sign-in page. Start again or sign in on the gateway.")
    val code = data.raw("user_code").takeIf { Regex("[A-Za-z0-9 -]{1,40}").matches(it) }.orEmpty()
    return ProviderSession(ref, url, code, System.currentTimeMillis() + (data.count("expires_in") ?: 900).coerceIn(1, 900) * 1000L)
}

internal data class CustomEndpoint(
    val id: String, val name: String, val url: String, val model: String, val models: List<String>, val mode: String,
    val context: Int?, val discover: Boolean, val hasKey: Boolean, val current: Boolean, val source: String, val editable: Boolean,
    val canClearCurrentKey: Boolean = false,
) {
    val canClear get() = hasKey && (!current || canClearCurrentKey)
}
internal fun endpointAddress(text: String): String? {
    val raw = text.trim()
    if (raw.length !in 9..2048 || raw.any { it.isWhitespace() || it < ' ' || it == '\\' } || masked(raw) != raw) return null
    val url = runCatching { URI(raw) }.getOrNull() ?: return null
    val local = url.host?.lowercase() in listOf("localhost", "127.0.0.1", "[::1]")
    if (url.host.isNullOrEmpty() || url.port !in -1..65535 || url.port == 0 || url.rawUserInfo != null ||
        url.rawFragment != null || url.rawQuery != null || (httpsLink(raw) == null && !(local && url.scheme == "http"))) return null
    return raw.trimEnd('/')
}
/** Keep an existing credential bound to the same scheme, host and effective port.
 * Even a validation request can use a gateway's saved key. */
internal fun sameEndpointOrigin(before: String, after: String): Boolean {
    val first = URI(endpointAddress(before) ?: return false)
    val next = URI(endpointAddress(after) ?: return false)
    fun port(uri: URI) = if (uri.port != -1) uri.port else if (uri.scheme.equals("https", true)) 443 else 80
    return first.scheme.equals(next.scheme, true) && first.host.equals(next.host, true) && port(first) == port(next)
}

internal fun endpointsFrom(data: JSONObject) = data.rows("endpoints", true).mapNotNull { row ->
    val id = row.id("id").takeIf(::providerSlug) ?: return@mapNotNull null
    val url = endpointAddress(row.raw("base_url")).orEmpty()
    val mode = row.raw("api_mode")
    CustomEndpoint(id, row.text("name", 512).ifEmpty { id }, url, row.id("model").takeIf(::modelId).orEmpty(),
        row.strings("models").filter(::modelId).distinct(), mode.takeIf { it in endpointModes }.orEmpty(),
        row.count("context_length")?.takeIf { it > 0 }, row.flag("discover_models", true), row.flag("has_api_key"),
        row.flag("is_current"), row.text("source"), row.editable() && data.editable() && url.isNotEmpty() && mode in endpointModes,
        row.opt("can_clear_current_key") == true)
}
internal suspend fun ServiceGateway.customProviders() = endpointsFrom(request(CUSTOM))
internal data class EndpointDraft(
    val name: String = "", val url: String = "", val model: String = "", val mode: String = "", val context: String = "",
    val discover: Boolean = true, val removeKey: Boolean = false, val additional: String = "",
) {
    constructor(row: CustomEndpoint) : this(row.name, row.url, row.model, row.mode, row.context?.toString().orEmpty(), row.discover)
    val address get() = endpointAddress(url)
    val additions get() = splitList(additional)
    fun acceptsAddress(before: CustomEndpoint) = address == before.url ||
        (before.source != "direct-config" && sameEndpointOrigin(before.url, url) && !removeKey)
    fun problemFor(before: CustomEndpoint?, test: Boolean): String? = when {
        address == null -> "Use HTTPS or the gateway’s local HTTP address without credentials, queries or fragments."
        before != null && !before.editable -> "This endpoint is managed on the gateway."
        before != null && removeKey && address != before.url -> "Save the address separately from removing the key."
        before != null && !acceptsAddress(before) -> "Add a separate endpoint for a different server, port or protocol."
        (!test || name.isNotBlank()) && !modelId(name.trim()) -> "Enter a name without credentials."
        (!test || model.isNotBlank()) && !modelId(model.trim()) -> "Enter a model ID."
        mode !in endpointModes -> "Choose a supported API mode."
        context.isNotBlank() && (context.trim().toIntOrNull() ?: 0) < 1 -> "Enter a positive whole number for the context window."
        additions.size > 32 || additions.any { !modelId(it) } -> "Enter up to 32 model IDs, one per line."
        removeKey && before?.canClear != true -> "Choose another default before removing this key."
        removeKey && test -> "Save the key removal before testing."
        else -> null
    }
    fun body(before: CustomEndpoint?, test: Boolean, key: String? = null): JSONObject {
        insist(problemFor(before, test) == null && (key == null || !removeKey && safeCredential(key)), "Review the provider fields.")
        val answer = obj("name" to name.trim(), "base_url" to address, "model" to model.trim(), "api_mode" to mode,
            "discover_models" to discover, "make_default" to false, "id" to before?.id,
            "api_key" to if (removeKey) "" else key?.trim(), "context_length" to context.trim().toIntOrNull())
        if (before?.context != null && context.isBlank()) answer.put("context_length", JSONObject.NULL)
        if (removeKey) answer.put("clear_current_key", before!!.current)
        if (!test && additions.isNotEmpty()) answer.put("models", org.json.JSONArray(additions))
        return answer
    }

    fun confirmed(before: CustomEndpoint?, saved: CustomEndpoint, replaced: Boolean): Boolean =
        (before == null || saved.id == before.id && saved.current == before.current) &&
            saved.name == name.trim() && saved.url == address && saved.model == model.trim() && saved.mode == mode &&
            saved.context == context.trim().toIntOrNull() && saved.discover == discover &&
            saved.hasKey == (!removeKey && (replaced || before?.hasKey == true)) &&
            saved.models.containsAll(additions) && saved.models.containsAll(before?.models.orEmpty())
}
internal suspend fun ServiceGateway.checkEndpoint(before: CustomEndpoint?, draft: EndpointDraft) {
    val data = request(CUSTOM)
    insist(data.editable(), "The gateway manages custom providers.")
    val all = endpointsFrom(data)
    if (before != null) insist(before.editable && all.singleOrNull { it.id == before.id } == before && draft.acceptsAddress(before), CHANGED)
    val name = draft.name.trim()
    val slug = name.replace(Regex("[^a-zA-Z0-9_-]+"), "-").trim('-', '_').lowercase()
    insist((before != null || name.isEmpty() || (slug.isNotEmpty() && all.none { it.id.equals(slug, true) })) &&
        all.none { it.id != before?.id && it.name.equals(name, true) }, "Choose a unique endpoint name.")
}
