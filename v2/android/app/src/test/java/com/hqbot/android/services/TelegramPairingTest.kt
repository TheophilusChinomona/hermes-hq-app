package com.hqbot.android.services

import com.hqbot.android.scan.QrRead
import com.hqbot.android.scan.decodeQr
import org.junit.Assert.*
import org.junit.Test

class TelegramPairingTest {
    private val start = "https://t.me/BotFather?start=fixture"
    private val payload get() = obj("deep_link" to start, "pairing_id" to "fictional-link")

    @Test fun pairingDeadlineAcceptsDatesAndBothUnitsOfUnixTime() {
        val expected = 1_800_000_000_000L
        assertEquals(expected, telegramDeadline("2027-01-15T08:00:00Z"))
        assertEquals(expected, telegramDeadline("2027-01-15T02:00:00-06:00"))
        assertEquals(expected, telegramDeadline(1_800_000_000))
        assertEquals(expected, telegramDeadline(expected))
        for (bad in listOf("yesterday", "NaN", -1, 1e40)) assertNull(telegramDeadline(bad))
        assertThrows(ServiceProblem::class.java) { TelegramLink.read(payload.put("expires_at", "bad")) }
    }

    @Test fun displayTimeAndExpiryRespectTheOriginalDeadline() {
        val link = TelegramLink.read(payload.put("expires_at", 1_800_000_000))
        val now = 1_800_000_000_000L
        assertEquals("2:05", link.remaining(now - 125_600L))
        assertFalse(link.expired(now - 1))
        assertTrue(link.expired(now))
        assertEquals("0:00", link.remaining(now + 10_000))
        assertNull(TelegramLink.read(payload).remaining(now))
        assertFalse(link.toString().contains("fictional"))
    }

    @Test fun qrPayloadNeverSendsSomeoneToAnUnrelatedDestination() {
        for (url in listOf("http://t.me/BotFather", "https://t.me:444/desk", "https://t.me.example.com/bot",
            "https://example.org@t.me/BotFather", "https://t.me//example.com", "https://t.me/BotFather#other",
            "tg://resolve?domain=name&domain=second", "tg://login?token=sample", "https://t.me/%0Dsample")) {
            assertNull(safeTelegramLink(url))
            assertNull(TelegramLink.read(payload.put("qr_payload", url)).qr)
        }
        assertNull(TelegramLink.read(payload.put("qr_payload", "https://t.me/another")).qr)
        assertEquals(start, safeTelegramLink("tg://resolve?domain=BotFather&start=fixture"))
        assertEquals(start, TelegramLink.read(obj("qr_payload" to start, "pairing_id" to "studio")).link)
        assertThrows(ServiceProblem::class.java) { TelegramLink.read(payload.put("pairing_id", "../outside")) }
    }

    @Test fun phoneScannerCanDecodeTheExactDisplayedLink() {
        val bits = telegramPixels(start)
        val side = 7 * bits.width
        val bytes = ByteArray(side * side) { if (bits[it % side / 7, it / side / 7]) 0 else -1 }
        assertEquals(start, (decodeQr(bytes, side, side) as QrRead.Code).text)
        assertThrows(IllegalArgumentException::class.java) { telegramPixels("https://example.org/") }
    }

    @Test fun expiredAndWaitingRepliesNeverSuggestAnOwner() {
        for (state in listOf("expired", "canceled", "cancelled"))
            assertThrows(TelegramExpired::class.java) { telegramStatus(obj("status" to state)) }
        assertNull(telegramStatus(obj("status" to "waiting", "owner_user_id" to "42")))
        val row = obj("status" to "ready", "owner_user_id" to 42, "bot_username" to "studio")
        assertEquals(TelegramOwner("studio", "42"), telegramStatus(row))
        assertEquals("", telegramStatus(row.put("owner_user_id", "1,2"))!!.owner)
        assertEquals("", telegramStatus(row.put("owner_user_id", "2 2"))!!.owner)
    }
}
