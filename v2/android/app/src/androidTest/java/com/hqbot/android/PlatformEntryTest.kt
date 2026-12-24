package com.hqbot.android

import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PlatformEntryTest {
    private val app get() = InstrumentationRegistry.getInstrumentation().targetContext

    @Test fun largeConversationShareUsesATemporaryReadOnlyPipeAndKeepsTheClipboardCopy() {
        val value = "Maple:\nThe sketch is ready. 🍁\n\n".repeat(6_000)
        val resolver = app.contentResolver
        fun read(uri: android.net.Uri) = resolver.openInputStream(uri)!!.bufferedReader().use { it.readText() }
        fun prepare(text: String = value, current: Boolean = true) = kotlinx.coroutines.runBlocking {
            chatShareIntent(app, text) { current }
        }
        val previous = ToolClipboard.stage(app, "A copied step.")
        try {
            val send = requireNotNull(prepare())
            assertEquals(android.content.Intent.ACTION_SEND, send.action)
            assertEquals("text/plain", send.type)
            assertEquals(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION, send.flags)
            assertNull(send.getStringExtra(android.content.Intent.EXTRA_TEXT))
            val file = send.clipData!!.getItemAt(0).uri
            assertEquals(file, send.getParcelableExtra<android.net.Uri>(android.content.Intent.EXTRA_STREAM))
            assertEquals("conversation.txt", file.lastPathSegment)
            assertEquals(value, read(file))
            assertEquals("A copied step.", read(previous))
            assertThrows(java.io.FileNotFoundException::class.java) { resolver.openFileDescriptor(file, "rw") }
            assertNull(prepare(current = false))
            assertEquals(value, read(file))
            val replacement = requireNotNull(prepare()).clipData!!.getItemAt(0).uri
            assertNotEquals(file, replacement)
            assertThrows(java.io.FileNotFoundException::class.java) { read(file) }
            assertEquals("A copied step.", read(previous))
            ToolClipboard.clear()
            assertThrows(java.io.FileNotFoundException::class.java) { read(replacement) }
        } finally { ToolClipboard.clear() }
    }

    @Test fun launcherUpdateClearsPrivateRowsAndImageFromTheSameRemoteViews() {
        val choice = WidgetChoice(WidgetKind.Tasks, "all")
        val link = choice.link("sample-gateway", "private-task")
        val frame = WidgetFrame(WidgetKind.Tasks, "Studio queue", "1 open task", choice.link("sample-gateway"),
            listOf(WidgetLine("Review the fictional finish", link)), chart = listOf(5.0, 8.0, 12.0))
        val address = summaryIntent(app, link)
        assertEquals(ACTION_START, address.action)
        assertEquals("widget", address.data!!.host)
        assertFalse(address.toUri(0).contains("private-task"))
        assertFalse(address.toUri(0).contains("sample-gateway"))
        val picture = frame.art()
        assertNotNull(picture)
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val views = summaryViews(app, WidgetKind.Tasks, frame, picture)
            val content = views.apply(app, android.widget.FrameLayout(app))
            val first = content.findViewById<android.widget.TextView>(R.id.widget_line1)
            val image = content.findViewById<android.widget.ImageView>(R.id.widget_art)
            val header = content.findViewById<android.widget.TextView>(R.id.widget_heading)
            assertTrue(first.text.contains("fictional"))
            assertNotNull(image.drawable)
            summaryViews(app, WidgetKind.Tasks, null, null).reapply(app, content)
            assertEquals("Tasks", header.text.toString())
            assertEquals("", first.text.toString())
            assertEquals(android.view.View.GONE, first.visibility)
            assertNull(image.drawable)
        }
    }
    @Test fun everyNativeBackdropDecodesForBothAppearances() {
        val raw = app.assets.open("backdrops/presets.json").bufferedReader().use { it.readText() }
        val presets = BackdropPreset.read(org.json.JSONArray(raw))
        assertEquals(53, presets.size)
        val artworks = presets.filter { it.id != "glow" && it.group != "Solids" }
        assertEquals(41, artworks.size)
        for (item in artworks) {
            for (suffix in listOf("light", "dark")) {
                val name = "backdrops/" + item.id + "_" + suffix + ".jpg"
                val size = android.graphics.BitmapFactory.Options().apply { inSampleSize = 8 }
                val image = app.assets.open(name).use { android.graphics.BitmapFactory.decodeStream(it, null, size) }
                assertNotNull(name, image)
                assertEquals(name, 125, image!!.width)
                assertEquals(name, 225, image.height)
                image.recycle()
            }
        }
    }

    @Test fun allRuntimeDependenciesHaveReadableVerifiedOfflineNotices() {
        fun bundled(path: String) = app.assets.open(path).bufferedReader().use { it.readText() }
        val index = requireNotNull(com.hqbot.android.about.readNoticeIndex(BuildConfig.HQ_FIREBASE, ::bundled))
        assertFalse(index.skippedRows)
        assertTrue(index.libraries.size > 40)
        assertEquals(index.libraries.size, index.libraries.distinctBy { it.id }.size)
        assertTrue(index.libraries.any { it.artifact == "io.github.webrtc-sdk:android" })
        assertTrue(index.libraries.any { it.artifact == "org.jsoup:jsoup" })
        assertEquals(BuildConfig.HQ_FIREBASE, index.libraries.any { it.artifact == "com.google.firebase:firebase-messaging" })
        for (notice in index.libraries) {
            assertFalse(notice.id, notice.incomplete)
            assertTrue(notice.id, notice.licenses.isNotEmpty() && notice.files.isNotEmpty())
        }
        for (file in index.libraries.flatMap { it.files }.distinct()) {
            val bytes = app.assets.open(file.path).use { it.readBytes() }
            val hash = java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { "%02x".format(it.toInt() and 255) }
            assertEquals(file.path, "notices/" + hash + ".txt")
            assertTrue(file.path, bytes.toString(Charsets.UTF_8).isNotBlank())
        }
    }

    @Test fun canLoadGeneratedDeviceKeyOnAndroidWithoutConnecting() {
        val device = DeviceKey.generate()
        val ssh = com.jcraft.jsch.JSch()
        val key = device.pem.toByteArray()
        try {
            assertTrue(device.publicLine.startsWith("ssh-ed25519 "))
            ssh.addIdentity("HQ instrumentation", key, null, null)
            assertEquals(1, ssh.identityNames.size)
        } finally { key.fill(0); ssh.removeAllIdentity() }
    }

    @Test fun encryptedCallHistoryIsRemovedForOnlyOneGateway() = kotlinx.coroutines.runBlocking {
        val one = com.hqbot.android.calls.CallOwner(id(), "ivy", "studio", false)
        val two = one.copy(account = id())
        val first = com.hqbot.android.calls.CallHistory(app, one)
        val second = com.hqbot.android.calls.CallHistory(app, two)
        val record = com.hqbot.android.calls.CallRecord(id(), timeNow(), 32, 2, 2, false, emptyList())
        try {
            first.ended(record)
            second.ended(record)
            assertEquals(listOf(record), first.records().first)
            com.hqbot.android.calls.CallHistory.forget(app, one.account)
            assertTrue(first.records().first.isEmpty())
            assertEquals(listOf(record), second.records().first)
        } finally {
            com.hqbot.android.calls.CallHistory.forget(app, one.account)
            com.hqbot.android.calls.CallHistory.forget(app, two.account)
        }
    }

    @Test fun encryptedAlertRestoresOnceOnColdStartAndStaysWithAccount() {
        val owner = id()
        val other = id()
        val vault = Vault(app)
        val now = timeNow()
        val thread = ThreadRef("ivy", "studio", "Fictional project")
        try {
            val first = vault.issueAlert(owner, thread, now)
            val second = vault.issueAlert(owner, thread, now)
            val fresh = Vault(app)
            assertNull(fresh.takeAlert(listOf(other), second.token, now))
            assertNull(fresh.takeAlert(listOf(owner), first.token, now))
            assertEquals(second, fresh.takeAlert(listOf(other, owner), second.token, now))
            assertNull(vault.takeAlert(listOf(owner), second.token, now))
            val expiring = vault.issueAlert(owner, thread, now)
            assertNull(vault.takeAlert(listOf(owner), expiring.token, now + 7L * 86400_000))
            vault.removeAccount(owner)
            assertNull(Vault(app).read("$owner/alerts"))
        } finally { vault.removeAccount(owner) }
    }

    @Test fun disablingOfflineStorageRemovesHistoryWithoutDeletingDrafts() {
        val owner = id()
        val other = id()
        val vault = Vault(app)
        try {
            val data = obj("text" to "Fictional message")
            for (key in listOf("$owner/history/a", "$owner/history/b", "$owner/draft/a", "$other/history/a"))
                vault.write(key, data)
            vault.removeHistory(owner)
            assertNull(vault.read("$owner/history/a"))
            assertNull(vault.read("$owner/history/b"))
            assertEquals("Fictional message", vault.read("$owner/draft/a")?.text("text"))
            assertEquals("Fictional message", vault.read("$other/history/a")?.text("text"))
            vault.removeAccount(owner)
            assertNull(vault.read("$owner/draft/a"))
        } finally { vault.removeAccount(owner); vault.removeAccount(other) }
    }
}
