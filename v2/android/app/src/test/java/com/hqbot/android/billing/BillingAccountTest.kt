package com.hqbot.android.billing

import java.math.BigDecimal
import java.time.Instant
import java.util.Locale
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal const val TEST_NOW = 1_800_000_000_000L
internal fun future(offset: Long = DAY_MS): String = Instant.ofEpochMilli(TEST_NOW + offset).toString()
internal fun fixture(vararg fields: Pair<String, Any>): JSONObject = JSONObject().apply {
    for ((key, value) in fields) put(key, value)
}

class BillingAccountTest {
    private val absent = BillingRead<JSONObject>(issue = BillingIssue.Unsupported)
    private fun state(json: JSONObject) = accountView(BillingRead(json), absent).value!!

    @Test fun freeAndSignedOutSuppressAmountsAndSubscriptions() {
        val sub = BillingRead(fixture("logged_in" to true, "org_name" to "Other", "paid_plan" to true))
        val free = fixture("free_tier_account" to true, "logged_in" to true, "balance_display" to "$42",
            "free_tier_model" to "Cedar")
        assertEquals(BillingAccount(NousState.FreeTier, freeModel = "Cedar"), accountView(BillingRead(free), sub).value)
        val signedOut = fixture("logged_in" to false, "balance_display" to "$42")
        assertEquals(BillingAccount(NousState.SignedOut), accountView(BillingRead(signedOut), sub).value)
        assertEquals(BillingAccount(NousState.SignedOut), accountView(sub, BillingRead(signedOut)).value)
        assertNull(accountView(BillingRead(fixture("balance_display" to "$5")), absent).value)
    }

    @Test fun billingAndSubscriptionMustReferToTheSameAccount() {
        val account = fixture("logged_in" to true, "org_name" to "Fieldwork", "org_id" to "one")
        val sub = fixture("logged_in" to true, "org_name" to "Fieldwork", "org_id" to "two")
        assertEquals(BillingIssue.Changed, accountView(BillingRead(account), BillingRead(sub)).issue)
        sub.put("org_id", "one").put("org_name", "Orchard")
        assertEquals(BillingIssue.Changed, accountView(BillingRead(account), BillingRead(sub)).issue)
        assertNull(accountView(absent, absent).value)
    }

    @Test fun creditsAndBalanceRemainSeparateWithUncappedTopUps() {
        val info = state(JSONObject("""{
            "logged_in":true,"org_name":"Studio","balance_display":"$12.50","role":"FINANCE_ADMIN",
            "usage":{"available":true,"plan_name":"Studio","status":"active","total_spendable_display":"$22.50",
                "plan_bar":{"remaining_display":"$10","total_display":"$40","fill_fraction":0.75},
                "topup_bar":{"remaining_display":"$12.50","fill_fraction":1}},
            "auto_reload":{"enabled":true,"reload_to_usd":"40","threshold_display":"$10"},
            "monthly_cap":{"spent_this_month_usd":"2","limit_display":"$50","is_default_ceiling":true},
            "keep_going_on_credits":false
        }"""))
        val credits = info.credits!!
        assertEquals("Studio", info.organization)
        assertEquals("Finance administrator", info.role)
        assertNull(info.paid)
        assertEquals(BigDecimal("12.50"), info.balance)
        assertEquals(BigDecimal("22.50"), credits.available)
        assertEquals("Active", credits.status)
        assertEquals(0.25, credits.allowance!!.left!!, 0.0001)
        assertNull(credits.topUp!!.left)
        assertEquals(AutoReload(true, BigDecimal("40"), BigDecimal("10")), info.reload)
        assertEquals(MonthlyCap(BigDecimal("50"), BigDecimal("2"), true), info.cap)
        assertEquals(false, info.keepGoing)
    }

    @Test fun directionalFallbacksDoNotInvertTheReportedCreditAmounts() {
        val bar = fixture("remaining_display" to "$5", "total_display" to "$20", "fill_fraction" to 0.25)
        val source = fixture("available" to true, "plan_bar" to bar)
        assertEquals(0.25, parseCredits(source, embedded = false)!!.allowance!!.left!!, 0.0001)
        assertEquals(0.25, parseCredits(source)!!.allowance!!.left!!, 0.0001)
        bar.remove("total_display")
        bar.put("pct_used", 60)
        assertEquals(0.4, parseCredits(source)!!.allowance!!.left!!, 0.0001)
        bar.remove("pct_used")
        assertEquals(0.75, parseCredits(source)!!.allowance!!.left!!, 0.0001)
        assertEquals(0.25, parseCredits(source, embedded = false)!!.allowance!!.left!!, 0.0001)
        bar.remove("fill_fraction")
        assertNull(parseCredits(source)!!.allowance!!.left)
    }

    @Test fun expiredPlanNeverRollsOverItsOwnReadings() {
        val source = fixture("available" to true, "renews_at" to future(), "renews_display" to "Tomorrow",
            "subscription_remaining_display" to "$1", "topup_remaining_display" to "$4", "total_spendable_display" to "$5")
        val credits = parseCredits(source)!!
        assertEquals(BigDecimal.ONE, credits.live(TEST_NOW).allowance!!.remaining)
        val expired = credits.live(TEST_NOW + DAY_MS)
        assertNull(expired.allowance)
        assertNull(expired.available)
        assertNull(expired.renewalLabel)
        assertEquals(BigDecimal("4"), expired.topUp!!.remaining)
        assertNull(parseCredits(source.put("renews_at", "bad date"))!!.available)
        assertNull(parseCredits(source.put("available", false)))
        assertNull(parseCredits(fixture("available" to true)))
    }

    @Test fun cycleEndAlsoExpiresCreditsWhenNoRenewalWasSupplied() {
        val billing = fixture("logged_in" to true,
            "usage" to fixture("available" to true, "subscription_remaining_display" to "$13",
                "total_spendable_display" to "$13"))
        val sub = fixture("logged_in" to true, "current" to fixture("cycle_ends_at" to future()))
        val info = accountView(BillingRead(billing), BillingRead(sub)).value!!
        val nous = ProviderLimits("Nous", current = true, builtInNous = true)
        val other = ProviderLimits("Other", current = false)
        assertEquals(listOf(other), unreportedBalances(listOf(nous, other), info, TEST_NOW))
        assertNull(info.currentCredits(TEST_NOW + DAY_MS)?.available)
        assertNull(info.currentCredits(TEST_NOW + DAY_MS)?.allowance)
        assertFalse(info.reportsBalance(TEST_NOW + DAY_MS))
    }

    @Test fun pendingChangeIsInformationalAndOnlyTheCurrentTierIsRead() {
        val sub = JSONObject("""{
            "logged_in":true,"paid_plan":true,"context":"team","role":"OWNER",
            "current":{"tier_id":"a","tier_name":"Studio","monthly_credits":"200","credits_remaining":"120.5",
                "cycle_ends_at":"${future()}","pending_downgrade_tier_name":"Plus","pending_downgrade_at":"${future()}"},
            "tiers":[{"tier_id":"a","is_current":true,"name":"Studio","dollars_per_month_display":"$50"},
                     {"tier_id":"b","is_current":false,"name":"Other plan","dollars_per_month_display":"$99"}]
        }""")
        val info = accountView(absent, BillingRead(sub)).value!!
        val plan = info.subscription!!
        assertEquals("Team", info.context)
        assertEquals("Owner", info.role)
        assertEquals(true, info.paid)
        assertEquals("Studio", info.planName)
        assertEquals(BigDecimal("50"), plan.monthlyPrice)
        assertEquals(BigDecimal("200"), plan.monthlyCredits)
        assertEquals(BigDecimal("120.5"), plan.remaining)
        assertEquals("Plus", plan.nextTier)
        assertEquals(TEST_NOW + DAY_MS, plan.changesAt)
        assertFalse(info.toString().contains("Other plan"))
        sub.getJSONObject("current").put("cancel_at_period_end", true).put("cancellation_effective_at", future())
        val cancelling = accountView(absent, BillingRead(sub)).value!!.subscription!!
        assertTrue(cancelling.cancelling)
        assertNull(cancelling.nextTier)
        assertEquals(TEST_NOW + DAY_MS, cancelling.cancellationAt)
    }

    @Test fun accountProjectionDoesNotRetainSensitiveFieldsOrUntrustedLabels() {
        val info = state(JSONObject("""{
            "logged_in":true,"org_name":"person@example.invalid","role":"credential-X","org_id":"omit-1",
            "card":{"display":"omit-2","last4":"omit-3"},"payment_method":{"email":"omit-4"},
            "portal_url":"https://example.invalid/omit-5","auto_reload":{"enabled":false,
              "reload_to_display":"$77","card":{"payment_method_id":"omit-6"}},
            "usage":{"available":true,"status":"omit-7","plan_name":"Bearer omit-8","renews_display":"omit-9"},
            "balance_display":"$2 omit-10","balance_usd":"-2.50",
            "invoices":[{"number":"omit-11","total_display":"$9","status":"paid","date_display":"Dec 2, 2026",
              "download_url":"omit-12"},{"amount_display":{"text":"omit-13"}}]
        }"""))
        assertEquals(BigDecimal("-2.50"), info.balance)
        assertEquals(AutoReload(false, null, null), info.reload)
        assertEquals(listOf(Invoice("Dec 2, 2026", BigDecimal("9"), "Paid")), info.invoices)
        assertNull(info.organization)
        assertNull(info.credits)
        assertNull(info.role)
        assertFalse(info.toString().contains("omit-"))
        assertFalse(info.toString().contains("example.invalid"))
    }

    @Test fun missingOrMalformedMoneyIsNotZero() {
        assertEquals("-$1,234.50", usdValue("$-1,234.5")!!.money(Locale.US))
        assertEquals("-$1.24", usdValue("−$1.235")!!.money(Locale.US))
        assertEquals("$0.00", usdValue("$0")!!.money(Locale.US))
        assertEquals(BigDecimal("0.125"), usdValue("0.125", plain = true))
        for (input in listOf("USD", "4", "$1/mo", "$1,2", "$1e9", "$-NaN", "$1.2.3", "$1234567890123456")) {
            assertNull(input, usdValue(input))
        }
        val incomplete = state(fixture("logged_in" to true, "paid_plan" to "true", "balance_usd" to JSONObject()))
        assertNull(incomplete.paid)
        assertNull(incomplete.balance)
    }

    @Test fun displayLabelsAndDatesUseARestrictedShape() {
        assertEquals("Café 北", safeLabel("Café 北"))
        assertEquals("lab/cedar:free", safeLabel("lab/cedar:free", model = true))
        for (unsafe in listOf("sk-sample", "acct_sample", "AKIAexample", "secret data", "https://unsafe.invalid",
            "person@example.invalid", "gateway.invalid", "A\u202eB", "A\nB", "Visa 0000", "A".repeat(90))) {
            assertNull(unsafe, safeLabel(unsafe, model = true))
        }
        assertEquals(TEST_NOW, instant(future(0)))
        assertNull(instant("yesterday"))
        assertNull(millis(-1))
        assertNull(millis(1.5))
    }
}
