package com.hqbot.android.services

import com.hqbot.android.GatewayError
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.net.URI
import java.time.Instant
import java.time.OffsetDateTime
import java.util.Locale
import org.json.JSONObject

/** Active pairing links are short lived. Never save a URL, QR image or pairing ID to disk. */
internal class TelegramLink private constructor(
    val reference: String, val link: String?, val qr: String?, val expiresAt: Long?, val suggested: String,
) {
    val path get() = TELEGRAM + "/" + segment(reference)
    fun expired(now: Long) = expiresAt?.let { now >= it } == true
    fun remaining(now: Long): String? {
        val end = expiresAt ?: return null
        val seconds = (end - now).coerceAtLeast(0) / 1_000L
        return String.format(Locale.ROOT, "%d:%02d", seconds / 60, seconds % 60)
    }

    companion object {
        fun read(data: JSONObject): TelegramLink {
            val id = data.id("pairing_id")
            insist(simpleName(id))
            val supplied = data.raw("qr_payload").ifBlank { data.raw("deep_link") }
            val url = telegramURL(data)
            val qr = safeTelegramLink(supplied)?.takeIf { it == url && it.length <= 1_280 }
            val expires = if (data.isNull("expires_at")) null else telegramDeadline(data.opt("expires_at"))
                ?: problem("Telegram returned an unreadable expiry time. Request another link.")
            return TelegramLink(id, url, qr, expires, data.text("suggested_username", 70))
        }
    }
}

internal fun telegramDeadline(raw: Any?): Long? {
    val value = raw?.toString()?.trim().orEmpty()
    val time = value.toDoubleOrNull()
    if (time != null) {
        if (!time.isFinite() || time < 0 || time > 253_402_300_799_999L) return null
        return if (time >= 100_000_000_000) time.toLong() else (time * 1_000).toLong()
    }
    return runCatching { Instant.parse(value).toEpochMilli() }.getOrNull()
        ?: runCatching { OffsetDateTime.parse(value).toInstant().toEpochMilli() }.getOrNull()
}

/** Follow the HTTPS equivalent of Telegram's own resolve links. All other schemes
 * and unrelated sites are rejected even if the gateway sets qr_payload. */
internal fun safeTelegramLink(value: String): String? {
    if (value.length !in 9..2_048 || value.any { it.code !in 33..126 } ||
        Regex("(?i)%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)").containsMatchIn(value)) return null
    val parsed = runCatching { URI(value) }.getOrNull() ?: return null
    val url = if (parsed.scheme.equals("tg", true)) {
        if (parsed.rawAuthority != "resolve" || parsed.rawPath != "" || parsed.rawFragment != null) return null
        val parts = parsed.rawQuery?.split('&') ?: return null
        val domain = parts.singleOrNull { it.startsWith("domain=") }?.substringAfter('=') ?: return null
        if (!domain.matches(Regex("[A-Za-z0-9_]{1,64}"))) return null
        val args = parts.filterNot { it.startsWith("domain=") }
        "https://t.me/" + domain + if (args.isEmpty()) "" else "?" + args.joinToString("&")
    } else value
    val uri = httpsLink(url) ?: return null
    if (!uri.host.equals("t.me", true) || uri.port !in listOf(-1, 443) || uri.rawFragment != null ||
        !uri.rawPath.startsWith('/') ||
        uri.rawPath.removePrefix("/").substringBefore('/').matches(Regex("[A-Za-z0-9_]{1,64}")).not() ||
        uri.normalize() != uri) return null
    return url
}

internal fun telegramPixels(value: String): BitMatrix {
    require(value == safeTelegramLink(value) && value.length <= 1_280)
    return QRCodeWriter().encode(value, BarcodeFormat.QR_CODE, 1, 1,
        mapOf(EncodeHintType.MARGIN to 4, EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M))
}

internal data class TelegramOwner(val bot: String, val owner: String) {
    override fun toString() = "TelegramOwner"
}

internal fun telegramStatus(data: JSONObject): TelegramOwner? {
    val status = data.id("status")
    if (status in setOf("expired", "cancelled", "canceled")) throw TelegramExpired()
    if (status != "ready") return null
    val id = data.id("owner_user_id").takeIf { it.matches(Regex("[0-9]{1,20}")) }.orEmpty()
    return TelegramOwner(data.text("bot_username", 70), id)
}

internal class TelegramExpired : Exception()

internal suspend fun ServiceGateway.telegramStatus(link: TelegramLink, clock: () -> Long = System::currentTimeMillis): TelegramOwner? {
    if (link.expired(clock())) throw TelegramExpired()
    val result = try { request(link.path).accepted() }
    catch (error: GatewayError) {
        if (error.code == 404 || error.code == 410) throw TelegramExpired()
        throw error
    }
    if (link.expired(clock())) throw TelegramExpired()
    return telegramStatus(result)
}
