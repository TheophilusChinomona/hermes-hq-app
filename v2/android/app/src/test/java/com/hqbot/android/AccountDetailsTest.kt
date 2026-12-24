package com.hqbot.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AccountDetailsTest {
    private val account = Account("studio", "Studio", "https://studio.example", Engine.HERMES, "gallery")
    private val other = Account("hills", "Hills", "https://hills.example", Engine.HERMES, "sample")
    private val thread = ThreadRef("ivy", "flower", "Plan")

    @Test fun providerIdentityNeverUsesOpaqueUserOrPairingIds() {
        val login = obj("provider" to "nous", "user" to "private-user-id",
            "deviceId" to "private-device-id", "loginName" to "local alias")
        assertEquals("Nous account", signedInLabel(Engine.HERMES, login))
        assertEquals("OpenClaw", signedInLabel(Engine.OPENCLAW, login))
        assertEquals("Gateway account", signedInLabel(Engine.HERMES, login.put("provider", "acme")))
        assertEquals("SSH connection", signedInLabel(Engine.HERMES, login.put("provider", "loopback")))
        assertEquals("SSH · studio.example", account.copy(base = "ssh://private@studio.example/4422").displayAddress)
    }

    @Test fun verifiedPasswordUserAndGatewayLabelRemainIndependent() {
        val login = obj("provider" to "sample", "user" to "internal", "loginName" to "gallery",
            "cookies" to obj("session" to "fictional"))
        assertEquals("gallery", signedInLabel(Engine.HERMES, login))
        assertEquals("Password account", signedInLabel(Engine.HERMES, login.put("loginName", "token=fictional")))
        assertEquals(account, Account.parse(account.json()))
        val renamed = Account.parse(account.copy(name = "Summer").json())
        assertEquals("gallery", renamed.accountLabel)
        assertEquals("Summer", renamed.name)
        assertEquals("Gateway account", Account.parse(account.json().apply { remove("signIn") }).accountLabel)
    }

    @Test fun personalNameAndPhotoStayLocalAndCannotBeImportedAsPreferences() {
        val profile = DevicePerson("River", "data:image/jpeg;base64,U2FtcGxl")
        val prefs = obj(DEVICE_PERSON to profile.json())
        assertEquals(profile, DevicePerson.parse(prefs))
        assertFalse(profile.toString().contains(profile.photo))
        assertFalse(exportPreferences(prefs).toString().contains("River"))
        for (doc in SharedDoc.entries) {
            assertFalse(DEVICE_PERSON in doc.localKeys)
            assertFalse(doc.project(prefs).toString().contains("River"))
        }
        SharedDoc.SETTINGS.adopt(prefs, obj(DEVICE_PERSON to DevicePerson("Another").json()))
        assertEquals(profile, DevicePerson.parse(prefs))
        assertNull(DevicePerson().json())
        assertTrue(DevicePerson.parse(obj(DEVICE_PERSON to obj("name" to "secret=example",
            "photo" to "https://invalid.example/picture"))).empty)
    }

    @Test fun reviewShowsWhatWillBeLostAndWhereTheAppWillGo() {
        val audio = Picked("sample", "file.m4a", "audio/mp4", 500)
        val draft = Draft(text = "private draft", files = listOf(audio))
        val unsure = draft.copy(uncertain = true)
        val review = removalReview(account, account, listOf(account, other), listOf(draft, unsure),
            listOf(PendingSend(thread, unsure)))!!
        assertEquals("Sign out", review.action)
        assertEquals(other, review.next)
        for (visible in listOf("1 draft", "1 audio attachment", "1 message with unconfirmed delivery",
            "switch to Hills", "gallery", "studio.example")) assertTrue(visible, review.detail.contains(visible))
        assertFalse(review.detail.contains("private draft"))
        assertFalse(review.detail.contains("file.m4a"))
        assertNotEquals(review, removalReview(account, account, listOf(account), emptyList(), emptyList()))
        assertFalse(review == removalReview(account, account, listOf(account, other), listOf(draft), emptyList()))
    }

    @Test fun removingAnInactiveAccountDoesNotDescribeTheActiveDraft() {
        val review = removalReview(other, account, listOf(other, account), listOf(Draft("Private")), emptyList())!!
        assertEquals("Remove gateway", review.action)
        assertEquals(account, review.next)
        assertTrue(review.detail.contains("stay on Studio"))
        assertEquals(0, review.drafts)
        assertNull(removalReview(Account.demo, Account.demo, listOf(Account.demo), emptyList(), emptyList()))
        assertNull(removalReview(other, account, listOf(account), emptyList(), emptyList()))
        assertTrue(removalReview(account, account, listOf(account), emptyList(), emptyList())!!.detail.contains("return to sign-in"))
    }

    @Test fun directSettingsSearchKeepsTheAccountInsideGateways() {
        for (engine in Engine.entries) {
            val pages = Directory.shown(engine, JSONObject())
            for (term in listOf("signed in as", "sign out", "chat display name", "logout")) {
                val hit = searchControls(term, pages, engine).single()
                assertEquals("gateway", hit.page)
                assertEquals("myAccount", hit.key)
            }
        }
        assertFalse(Directory.validPin(ACCOUNT_DETAIL))
    }
}
