package com.hqbot.android.services

import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/** Inputs go directly from a one-use protected dialog to the selected Bot's vault. The
 * navigation stack, the fictional workspace and the readback only receive public metadata. */
internal enum class VaultKind(val wire: String, val title: String, val fields: List<SecretField>) {
    Login("login", "Login", listOf(
        SecretField("identifier", "Email or username"),
        SecretField("password", "Password")
    )),
    Payment("payment", "Payment card", listOf(
        SecretField("card_number", "Card number"),
        SecretField("cardholder_name", "Name on card (optional)", false),
        SecretField("exp_month", "Expiry month (MM)"),
        SecretField("exp_year", "Expiry year (YYYY)"),
        SecretField("cvc", "Security code"),
        SecretField("billing_postal_code", "Billing postal code (optional)", false)
    )),
    Address("address", "Address", listOf(
        SecretField("address_line1", "Street address"),
        SecretField("address_line2", "Apartment or suite (optional)", false),
        SecretField("city", "City"),
        SecretField("state", "State or region (optional)", false),
        SecretField("postal_code", "Postal code"),
        SecretField("country", "Country")
    ))
}

internal fun vaultWebsite(raw: String): String? {
    val clean = raw.trim()
    if (clean.substringBeforeLast("/").endsWith(':') || clean.endsWith(':') ||
        clean.any { it in "%*?#@" }) return null
    return websiteOrigin(clean)
}

private const val BAD_FIELDS = "Check the required fields and try again. No details were saved."
private const val CHECK_ITEM = "Couldn’t confirm the new item. Check Passwords before adding anything else."

internal class WebsiteRecord(
    val kind: VaultKind, val label: String, val website: String,
) {
    override fun toString() = "WebsiteRecord"
    private val used = AtomicBoolean()
    fun problemWith(view: VaultView): String? = when {
        !view.canAdd -> "The gateway vault isn’t available for new items."
        !usableLabel(label) ->
            "Use a short public label without an account number or email address."
        vaultWebsite(website) != website -> "Enter an HTTPS website without a path, sign-in information or a query."
        view.items.any { it.backend == "local" && it.label.equals(label, true) } ->
            "This Bot already has a vault item with that label."
        else -> null
    }

    private fun secret(values: Map<String, String>): JSONObject {
        val fields = kind.fields.associateBy { it.key }
        insist(values.keys.all { it in fields } && fields.values.all {
            !it.required || !values[it.key].isNullOrBlank()
        }, BAD_FIELDS)
        val result = JSONObject()
        for ((key, raw) in values) {
            insist(raw.length <= 8192 && raw.none { it in "\r\n\u0000" }, BAD_FIELDS)
            val value = if (key == "password") raw else raw.trim()
            if (value.isBlank()) continue
            insist(value != label || key !in setOf("password", "card_number", "cvc"), BAD_FIELDS)
            when (key) {
                "identifier" -> result.put("identifier_type", if ('@' in value) "email" else "username")
                "card_number" -> {
                    val digits = value.replace(" ", "").replace("-", "")
                    insist(Regex("[0-9]{12,19}").matches(digits), BAD_FIELDS)
                    result.put(key, digits)
                    continue
                }
                "exp_month" -> insist(value.matches(Regex("0[1-9]|1[0-2]")), BAD_FIELDS)
                "exp_year" -> insist(value.matches(Regex("20[0-9]{2}")), BAD_FIELDS)
                "cvc" -> insist(value.matches(Regex("[0-9]{3,4}")), BAD_FIELDS)
            }
            result.put(key, value)
        }
        return result
    }

    suspend fun save(gateway: ServiceGateway, before: VaultView, fields: Map<String, String>) {
        insist(used.compareAndSet(false, true), CHECK_ITEM)
        problemWith(before)?.let { problem(it) }
        insist(gateway.mayAddItem, CHANGED)
        if (gateway.demo) insist(fields.isEmpty(), BAD_FIELDS)
        val data = if (gateway.demo) null else secret(fields)
        try {
            insist(gateway.vault() == before && gateway.mayAddItem, CHANGED)
            val result = gateway.createItem(this, data)
            val saved = result.accepted().id("id")
            insist(saved.isNotBlank() && before.items.none { it.id == saved }, CHECK_ITEM)
            val after = gateway.vault().items.singleOrNull { it.id == saved && it.backend == "local" }
            insist(after != null && after.label == label && after.kind == kind.wire && after.origin == website &&
                after.allowed.all { it == website } && after.originsValid, CHECK_ITEM)
        } catch (cancel: kotlinx.coroutines.CancellationException) {
            throw cancel
        } catch (failure: Exception) {
            if (failure is ServiceProblem && failure.words == CHANGED && !submitted.get()) throw failure
            problem(CHECK_ITEM)
        } finally {
            data?.namesList()?.forEach { data.remove(it) }
        }
    }

    private val submitted = AtomicBoolean()
    fun requestBody(data: JSONObject?, demo: Boolean): JSONObject {
        insist(used.get() && demo == (data == null) && submitted.compareAndSet(false, true), CHANGED)
        return obj("kind" to kind.wire, "label" to label, "origin" to website, "secret" to data)
    }
}
