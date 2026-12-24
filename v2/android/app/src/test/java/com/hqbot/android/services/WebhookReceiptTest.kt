package com.hqbot.android.services

import org.junit.Assert.*
import org.junit.Test

class WebhookReceiptTest {
    private fun newReceipt() = WebhookReceipt.take(
        obj("name" to "gallery", "secret" to "fiction-stamp"), "gallery", 100L
    )!!

    @Test fun generatedAndSuppliedSecretsAreSeparateContracts() {
        val before = HookList(true, "", true, emptyList(), "1")
        val form = HookForm(name = "Gallery")
        val generated = form.payload(before, null)
        assertFalse(generated.has("secret"))
        assertEquals("fiction-stamp", form.payload(before, "fiction-stamp").getString("secret"))
        refused { form.payload(before, " ") }
        refused { form.payload(before.copy(enabled = false), null) }
    }

    @Test fun onlyTheNamedCreatedRouteHasASingleUseCopy() {
        val answer = obj("name" to "gallery", "secret" to "fiction-stamp")
        val receipt = WebhookReceipt.take(answer, "gallery", 100L)!!
        assertFalse(answer.has("secret"))
        assertFalse(receipt.toString().contains("fiction-stamp"))
        val copies = mutableListOf<String>()
        assertTrue(receipt.copy(100L, { true }) { copies.add(it) })
        assertFalse(receipt.copy(101L, { true }) { copies.add(it) })
        assertEquals(listOf("fiction-stamp"), copies)
    }

    @Test fun deniedExpiredDismissedOrFailedCopiesCannotBeRetried() {
        val revoked = newReceipt()
        assertFalse(revoked.copy(101L, { false }) { fail() })
        assertFalse(revoked.copy(101L, { true }) { fail() })
        assertFalse(newReceipt().copy(99L, { true }) { fail() })
        assertFalse(newReceipt().copy(100L + WebhookReceipt.LIFETIME, { true }) { fail() })
        val closed = newReceipt()
        closed.close()
        assertFalse(closed.copy(101L, { true }) { fail() })
        val failed = newReceipt()
        assertFalse(failed.copy(101L, { true }) { error("clipboard unavailable") })
        assertFalse(failed.copy(102L, { true }) { fail() })
    }

    @Test fun wrongRoutesAndMaskedOrMalformedReceiptsAreDiscarded() {
        for (answer in listOf(obj("name" to "other", "secret" to "fiction-stamp"),
            obj("name" to "gallery", "ok" to false, "secret" to "fiction-stamp"),
            obj("name" to "gallery"), obj("name" to "gallery", "secret" to "*****"),
            obj("name" to "gallery", "secret" to "wrong\nformat"))) {
            assertNull(WebhookReceipt.take(answer, "gallery", 100L))
            assertFalse(answer.has("secret"))
        }
    }
}
