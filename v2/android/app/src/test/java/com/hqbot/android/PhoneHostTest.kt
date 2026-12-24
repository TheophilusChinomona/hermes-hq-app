package com.hqbot.android

import com.hqbot.android.calls.CallOwner
import com.hqbot.android.phone.PhoneDraft
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PhoneHostTest {
    private val owner = CallOwner("studio", "ivy", "gallery", false)

    @Test fun reviewedDraftKeepsAttachmentsAndCannotBeAddedTwiceAfterRestart() {
        val value = PhoneDraft(owner, "call-1", "The frames will be ready on Friday.")
        val draft = Draft("Existing note", quote = "Proof two", links = listOf("https://example.org/"))
        val updated = requireNotNull(draft.withPhoneDraft(value))
        assertEquals("Existing note\n\n" + value.text, updated.text)
        assertEquals(draft.links, updated.links)
        assertEquals(draft.quote, updated.quote)
        assertFalse(updated.json().toString().contains("call-1"))
        val restored = Draft.parse(updated.json())
        assertSame(restored, restored.withPhoneDraft(value))
        assertNull(draft.copy(uncertain = true).withPhoneDraft(value))
        assertNull(draft.copy(text = "x".repeat(128000)).withPhoneDraft(value))
    }

    @Test fun onlyRecognizedLinksBecomeReviewable() {
        val valid = "hermes://phone-call?to=%2B12125550142&goal=Confirm+gallery+hours"
        assertEquals(listOf(valid), proposalLinks("Review [hours]($valid) then $valid."))
        assertTrue(proposalLinks("tel:+12125550142 https://example.org/phone-call?goal=hello").isEmpty())
        assertTrue(proposalLinks(valid + "&to=%2B12125550144").isEmpty())
        assertTrue(proposalLinks(valid.replace("phone-call?", "phone-call/anything?")).isEmpty())
    }

    @Test fun phoneVaultRejectsRetiredOwnersAndIsSeparateFromHistory() = runBlocking {
        val local = object : LocalStore {
            val map = linkedMapOf<String, JSONObject>()
            override fun read(key: String) = map[key]
            override fun write(key: String, data: JSONObject) { map[key] = data }
            override fun remove(key: String) { map.remove(key) }
            override fun removeHistory(account: String, legacy: Collection<String>) = Unit
            override fun removeAccount(account: String) { map.keys.removeAll { it.startsWith("$account/") } }
        }
        var account = "studio"
        val vault = PhoneBookStore(local) { account }
        vault.write("studio", "fictional")
        assertEquals("fictional", vault.read("studio"))
        assertEquals(listOf("studio/phone/calls"), local.map.keys.toList())
        account = "museum"
        assertTrue(runCatching { vault.write("studio", "other") }.isFailure)
        assertTrue(runCatching { vault.read("studio") }.isFailure)
        assertNull(vault.read("museum"))
        local.removeAccount("studio")
        assertTrue(local.map.isEmpty())
    }

    @Test fun recycledProfileHandlesCannotReopenPhoneReceipts() {
        val previous = obj("phoneOwners" to obj("ivy" to "before"))
        assertNotEquals("before", previous.rebindProfile("ivy", null).child("phoneOwners").text("ivy"))
        val shifted = previous.rebindProfile("ivy", "wren")
        assertNotEquals(shifted.child("phoneOwners").text("wren"), shifted.child("phoneOwners").text("ivy"))
    }
}
