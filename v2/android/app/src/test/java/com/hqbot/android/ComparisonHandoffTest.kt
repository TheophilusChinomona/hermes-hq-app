package com.hqbot.android

import com.hqbot.android.compare.*
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Only fictional, in-memory transcripts. This test never constructs a transport or intent. */
class ComparisonHandoffTest {
    private val now = 1_900_000_000_000L
    private val account = "sample-account"
    private val chat = ChatSnapshot(ThreadRef("ivy", "stored", "Sample"), "live", generation = 2,
        revision = 8, subscription = "sub", replayEpoch = "first")
    private val invoice = obj("store" to "Example Outfitters", "currency" to "USD", "total" to "140.39",
        "items" to JSONArray().put(obj("title" to "Trail Runner 2", "qty" to 1, "price" to "129.99"))
            .put(obj("title" to "Wool Socks", "qty" to 2, "price" to "10.40")),
        "approve_url" to "https://app.link.com/activity/approve/fictional_approval")
    private fun row(id: Int = 7, call: String = "order", body: JSONObject = invoice) =
        obj("role" to "assistant", "row_id" to id, "timestamp" to now / 1_000,
            "tool_calls" to JSONArray().put(obj("id" to call, "name" to "order_card", "args" to JSONObject(body.toString()))))
    private fun decide(source: JSONObject = row(), ask: Ask = Ask.ORDER): Proposal {
        val card = source.comparisonOffers(source.text("row_id"), now).single().card
        return requireNotNull(ReviewBook(listOf(card)).propose(card, card.optionIds.single(), ask, now))
    }
    private val request = decide()
    private val action = requireNotNull(request.action())
    private val receipt = Receipt("started", "one", 2, 8)
    private val input = comparisonInput(account, chat, "order", request, action)
    private fun answer(id: Int = 8, text: String = action.message) = obj("row_id" to id, "role" to "user",
        "content" to text, "admission_id" to "one", "submission_id" to "hq-$input")
    private fun response(vararg records: JSONObject) = obj("session_id" to "live", "stored_session_id" to "stored",
        "profile" to "ivy", "account_id" to account, "subscription_id" to "sub", "replay_epoch" to "first",
        "revision" to 8, "execution_generation" to 2, "rows" to JSONArray(records.toList()))
    private fun allowed(data: JSONObject, candidate: Proposal = request, at: Long = now) =
        comparisonStillCurrent(chat, "order", candidate, requireNotNull(candidate.action()), data, at, account)
    private fun page(data: JSONObject = response(row(), answer()), accepted: Receipt = receipt,
                     candidate: Proposal = request, at: Long = now) =
        approvedComparisonPage(chat, account, "order", candidate, requireNotNull(candidate.action()),
            input, accepted, data, at)

    @Test fun onlyAnAdmittedUnchangedApprovalCanProduceTheOriginalPage() {
        assertEquals("o-4a928c2e", request.itemId)
        assertEquals("[Hermes HQ order o-4a928c2e: pay]\nApprove this order in Link: Example Outfitters, total \$140.39. " +
            "I'm approving it in Link now. Once it says approved, place the order at exactly this total.", action.message)
        assertEquals("Approve in Link · \$140.39", action.message.comparisonReceiptLabel())
        assertTrue(allowed(response(row())))
        assertEquals(invoice.getString("approve_url"), page()?.checkedAddress())
        val active = JSONArray().put(obj("status" to "started", "admission_id" to "one"))
        assertNotNull(page(response(row(), answer()).put("pending", active)))
        assertNotNull(page(accepted = receipt.copy(userRowId = null)))
        val byId = answer().apply { remove("submission_id"); remove("admission_id") }
        assertNotNull(page(response(row(), byId)))
        assertNull(page(response(row(), byId), receipt.copy(userRowId = null)))
        val decline = decide(ask = Ask.CANCEL)
        assertEquals("[Hermes HQ order o-4a928c2e: cancel]\nDon't place this order. Nothing should be charged.",
            decline.action()!!.message)
        assertNull(page(candidate = decline))
        invoice.remove("approve_url")
        assertNull(page(candidate = decide()))
        invoice.put("approve_url", "https://www.paypal.com/checkoutnow?token=fictional_id")
        val paypal = decide().action()!!
        assertEquals("PayPal", paypal.approval?.provider)
        assertEquals(action.message.replace("Link", "PayPal"), paypal.message)
        assertFalse(paypal.message.contains("fictional_id"))
        assertFalse(paypal.toString().contains("fictional_id"))
        assertNull(page())
    }

    @Test fun handoffIsOneShotEvenWhenVerificationSuspendsOrTheBrowserRefuses() = runBlocking {
        val approved = requireNotNull(action.approval)
        val opened = mutableListOf<String>()
        val gate = ComparisonHandoff { address -> opened.add(address) }
        assertTrue(gate.attempt(approved, { true }) {
            assertFalse(gate.attempt(approved, { true }) { error("reentrant read") })
            page()
        })
        assertFalse(gate.attempt(approved, { true }) { error("second read") })
        assertEquals(listOf(invoice.getString("approve_url")), opened)
        for (condition in listOf("other", "background", "unverified", "refused")) {
            var foreground = true
            var launches = 0
            val once = ComparisonHandoff { launches++; false }
            assertFalse(once.attempt(approved, { foreground }) {
                when (condition) {
                    "other" -> ApprovalPage.parse("https://app.link.com/activity/approve/other")
                    "background" -> { foreground = false; page() }
                    "unverified" -> null
                    else -> page()
                }
            })
            foreground = true
            assertFalse(once.attempt(approved, { foreground }) { error("automatic retry") })
            assertEquals(if (condition == "refused") 1 else 0, launches)
        }
    }

    @Test fun pendingFailedAmbiguousOrForeignReceiptsNeverOpen() {
        for (status in listOf("unknown", "terminal", "queued", "failed", "started ", "rejected", ""))
            assertNull(status, page(accepted = receipt.copy(status = status)))
        for (bad in listOf(receipt.copy(generation = -1), receipt.copy(generation = 1), receipt.copy(generation = 3),
            receipt.copy(admission = ""), receipt.copy(admission = "other"), receipt.copy(userRowId = 9)))
            assertNull(page(accepted = bad))
        for ((key, value) in mapOf("profile" to "wren", "stored_session_id" to "other", "session_id" to "wrong",
            "account_id" to "other", "subscription_id" to "new", "replay_epoch" to "new", "revision" to 7,
            "queue_held" to true, "pending" to JSONArray().put(obj("admission_id" to "other", "status" to "started")),
            "prompts" to JSONArray().put(obj()), "ref" to obj("profile_id" to "wren"), "read_only" to true))
            assertNull(key, page(response(row(), answer()).put(key, value)))
        for ((key, value) in mapOf("role" to "assistant", "session_id" to "other", "profile" to "wren",
            "account_id" to "different", "row_id" to 7, "pending" to true, "automation" to true,
            "delivery" to "queued", "status" to "failed", "display_kind" to "hidden", "redacted" to true,
            "text" to "Different", "submission_id" to "unrelated", "admission_id" to "unrelated",
            "input_id" to "unrelated", "attachments" to JSONArray().put(obj()), "display_content" to action.message))
            assertNull(key, page(response(row(), answer().put(key, value))))
        assertNull(page(response(row())))
        assertNull(page(response(row(), answer(text = action.message + " Changed."))))
        assertNull(page(response(row(), answer(), answer(9))))
        assertNull(page(response(row(), answer(), answer(9, "I changed my mind."))))
        assertNull(page(response(row(), answer(), row(9, "new-order"))))
        assertNull(page(response(row(), answer(), obj("role" to "tool", "row_id" to 9,
            "tool_call_id" to "order", "is_error" to true))))
        assertNull(page(at = now - 1))
        assertNull(page(at = now + 86_400_000L))
    }

    @Test fun orderReviewAndProviderHandoffRejectConflictingNestedState() {
        val changes = listOf(
            obj("ok" to false), obj("available" to false), obj("execution_generation" to 3),
            obj("revision" to 7), obj("revision" to 9), obj("queue" to JSONArray().put(obj())),
            obj("pending" to JSONArray().put(obj("admission_id" to "peer", "status" to "started"))),
        )
        for (location in listOf("info", "ref")) {
            val same = obj("execution_generation" to "2", "revision" to "8", "queue" to JSONArray())
            assertTrue(allowed(response(row()).put(location, same)))
            assertNotNull(page(response(row(), answer()).put(location, same)))
            for (change in changes) {
                assertFalse(location, allowed(response(row()).put(location, change)))
                assertNull(location, page(response(row(), answer()).put(location, change)))
            }
        }
    }

    @Test fun approvalNeverRoundsARevisionOrGenerationToMatchItsReceipt() {
        for (bad in listOf(JSONObject.NULL, true, 8.5, "8e0", "8.0", 9_007_199_254_740_992L)) {
            assertNull(page(response(row(), answer()).put("revision", bad)))
            assertFalse(allowed(response(row()).put("revision", bad)))
        }
        assertNull(page(response(row(), answer()).put("execution_generation", 2.5)))
        assertNull(page(response(row(), answer().put("row_id", 8.9))))
        assertNotNull(page(response(row(), answer()).put("revision", 9).put("ref", obj("revision" to "9"))))
    }

    @Test fun onlyTheExpectedStartedRequestCanRemainDuringProviderHandoff() {
        val entry = obj("status" to "started", "admission_id" to receipt.admission, "profile" to "ivy")
        val state = obj("pending" to JSONArray().put(entry))
        assertFalse(allowed(response(row()).put("ref", state)))
        assertNotNull(page(response(row(), answer()).put("info", state)))
        entry.put("profile", "wren")
        assertNull(page(response(row(), answer()).put("info", state)))
    }

    @Test fun preflightRejectsIncompleteWindowsCompetingOwnersAndChangedTerms() {
        assertTrue(allowed(response(row()).put("info", obj("profile_name" to "ivy", "running" to false))))
        for ((field, value) in mapOf("display_messages" to JSONArray(), "rows" to JSONArray().put(row()).put(2),
            "pending" to "unavailable", "queue" to JSONArray().put(obj()), "running" to 0, "profile_name" to "wren",
            "ref" to obj("stored_session_id" to "elsewhere"), "info" to obj("account_id" to "different"),
            "replay_epoch" to "another", "subscription_id" to "another", "error" to true, "truncated" to true,
            "archived" to true, "read_only" to true, "reset" to true, "hidden" to true))
            assertFalse(field, allowed(response(row()).put(field, value)))
        for ((field, value) in mapOf("row_id" to 0, "role" to "user", "partial" to true, "phase" to "commentary",
            "model_only" to true, "display_content" to "", "status" to "canceled", "output_risk" to "unknown",
            "session_id" to "other", "profile" to "wren", "account_id" to "another", "row_kind" to "summary",
            "toolCalls" to JSONArray().put(obj())))
            assertFalse(field, allowed(response(row().put(field, value))))
        for ((field, value) in mapOf("pending" to true, "status" to "running", "state" to "failed",
            "tool_call_id" to "order-two", "argsText" to invoice.toString(), "tool_name" to "show_products",
            "profile_name" to "another bot", "account_id" to "another account", "session_id" to "another chat")) {
            val current = row()
            current.getJSONArray("tool_calls").getJSONObject(0).put(field, value)
            assertFalse(field, allowed(response(current)))
        }
        assertFalse(allowed(response(row(), row(8, "other", obj("store" to "Incomplete")))))
        assertFalse(allowed(response(row(), obj("role" to "tool", "row_id" to 8, "tool_call_id" to "order", "failed" to true))))
        assertFalse(allowed(response(row(), answer())))
        assertFalse(allowed(response(row(), answer().put("model_only", true))))
        assertFalse(allowed(response(row()), at = now - 1))
        invoice.put("note", "A changed fictional fulfillment condition")
        assertEquals(request.itemId, decide().itemId)
        assertFalse(allowed(response(row())))
        assertNull(page())
        assertFalse(decide().card.content.toString().contains("fulfillment condition"))
    }

    @Test fun fieldOrderIsIrrelevantButPrivateTermsAndCurrencyMustMatch() {
        val reordered = obj("approve_url" to invoice.get("approve_url"), "items" to invoice.get("items"),
            "total" to invoice.get("total"), "currency" to "USD", "store" to invoice.get("store"))
        assertTrue(allowed(response(row(body = reordered))))
        assertNotNull(page(response(row(body = reordered), answer())))
        val mixed = invoice.copyObject()
        mixed.getJSONArray("items").getJSONObject(1).put("currency", "EUR")
        assertNull(decide(row(body = mixed)).action())
        val imprecise = invoice.copyObject()
        imprecise.getJSONArray("items").getJSONObject(0).put("price", "129.991")
        imprecise.getJSONArray("items").getJSONObject(1).put("price", "10.399")
        assertNull(decide(row(body = imprecise)).action())
        val unknown = invoice.copyObject().put("status", 1)
        val closed = invoice.copyObject().put("state", "paid")
        for (body in listOf(unknown, closed, invoice.copyObject().put("replaced", true))) {
            val card = row(body = body).comparisonOffers("7", now).single().card
            assertEquals(OrderStatus.CLOSED, ReviewBook(listOf(card)).orderStatus(card, now))
            assertFalse(allowed(response(row(body = body))))
        }
        val expired = row().also { it.getJSONArray("tool_calls").getJSONObject(0).put("expires_at", now / 1_000 - 1) }
        assertFalse(allowed(response(expired)))
        assertNull(page(response(expired, answer())))
    }

    @Test fun decodedObjectsHaveTheSameStructuralLimitsAsText() {
        val source = row()
        val args = source.getJSONArray("tool_calls").getJSONObject(0).getJSONObject("args")
        args.put("extra", "é".repeat(128_001))
        assertTrue(source.comparisonOffers("7", now).isEmpty())
        var deep = obj()
        repeat(30) { deep = obj("child" to deep) }
        args.put("extra", deep)
        assertTrue(source.comparisonOffers("7", now).isEmpty())
    }

    @Test fun claimsAreStableWithinOneDecisionAndDistinctForAReissueOrNewOwner() {
        assertEquals(input, comparisonInput(account, chat, "order", decide(), decide().action()!!))
        assertNotEquals(input, comparisonInput("other", chat, "order", request, action))
        val next = decide(row(9, "second"))
        val cancellation = decide(ask = Ask.CANCEL)
        assertNotEquals(input, comparisonInput(account, chat, "second", next, next.action()!!))
        assertNotEquals(input, comparisonInput(account, chat, "order", cancellation, cancellation.action()!!))
        assertNotEquals(input, comparisonInput(account, chat.copy(thread = ThreadRef("wren", "stored", "Sample")), "order", request, action))
        assertNotEquals(input, comparisonInput(account, chat.copy(thread = ThreadRef("ivy", "other", "Sample")), "order", request, action))
        assertTrue(input.matches(Regex("card-[0-9a-f]{32}")))
    }

    @Test fun onlyProductWatchesShareAClaimAcrossRepeatedCards() {
        for ((route, ask) in listOf("shopping" to Ask.PRICE, "shopping" to Ask.STOCK, "shopping" to Ask.PURCHASE,
            "flights" to Ask.FARE, "flights" to Ask.BOOK, "hotels" to Ask.RATE, "hotels" to Ask.BOOK)) {
            fun claim(call: String): String {
                val raw = ComparisonSamples.sampleCall(route, call)
                val card = parseComparisonCard("assistant", "row-$call", raw, now)!!
                val chosen = card.optionIds[if (ask == Ask.STOCK) 1 else 0]
                val p = ReviewBook(listOf(card)).propose(card, chosen, ask, now)!!
                return comparisonInput(account, chat, call, p, p.action()!!)
            }
            assertEquals(ask == Ask.PRICE || ask == Ask.STOCK, claim("first") == claim("next"))
        }
    }

    @Test fun providerRoutesStayOnKnownHttpsApprovalPaths() {
        for (address in listOf("https://www.paypal.com/agreements/approve?ba_token=fictional",
            "https://www.paypal.com/cgi-bin/webscr?cmd=_express-checkout&token=fictional",
            "https://www.paypal.com/checkoutnow?token=fictional", "https://app.link.com/activity/approve/fictional-1"))
            assertEquals(address, ApprovalPage.parse(address)?.checkedAddress())
        for (address in listOf("https://app.link.com/activity/approve/fictional?return=elsewhere",
            "https://www.paypal.com/checkoutnow?token=one&token=two", "https://www.paypal.com/checkoutnow?redirect=other",
            "https://www.paypal.com/checkoutnow?token=one&next=other", "https://www.paypal.com/checkoutnow?token=%2F",
            "https://www.paypal.com/cgi-bin/webscr?cmd=_redirect&token=one", "https://www.paypal.com/checkoutnowevil",
            "https://www.paypal.com./checkoutnow", "https://paypal.com/checkoutnow", "https://www.paypal.com:443/checkoutnow",
            "https://app.link.com/activity/approve/test\n", "javascript:alert(1)", "intent://app.link.com/activity/approve/test"))
            assertNull(address, ApprovalPage.parse(address))
    }
}
