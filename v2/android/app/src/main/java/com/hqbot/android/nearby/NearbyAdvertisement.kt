package com.hqbot.android.nearby

import java.nio.charset.CharacterCodingException

internal const val OPENCLAW_SERVICE = "_openclaw-gw._tcp"

// Older NSD implementations can return a leading separator after resolving a service.
internal fun isOpenClawType(type: String?): Boolean =
    type != null && type.length <= OPENCLAW_SERVICE.length + 2 &&
        type.all { it.code < 128 } &&
        type.removePrefix(".").removeSuffix(".").equals(OPENCLAW_SERVICE, ignoreCase = true)

/** Only the reviewed destination can leave this feature. A TXT record cannot grant trust. */
internal class NearbyGateway private constructor(
    val name: String,
    val endpoint: String,
    val reviewAddress: String?,
) {
    companion object {
        private val allowedKeys = setOf("gatewayport", "gatewaytls", "tailnetdns", "lanhost", "displayname")

        fun parse(type: String?, name: String?, attributes: Map<String, ByteArray?>): NearbyGateway? {
            if (!isOpenClawType(type) || name == null || name.length !in 1..255 || name.isBlank() || attributes.size > 64) {
                return null
            }
            val fields = mutableMapOf<String, String>()
            for ((rawKey, bytes) in attributes) {
                if (rawKey.length > 16 || rawKey.any { it.code > 127 }) continue
                val key = rawKey.lowercase()
                if (key !in allowedKeys) continue
                if (key in fields || bytes == null || bytes.size > 255) return null
                fields[key] = try {
                    bytes.decodeToString(throwOnInvalidSequence = true)
                } catch (_: CharacterCodingException) {
                    return null
                }
            }

            val portText = fields["gatewayport"].orEmpty().trim().ifEmpty { "18789" }
            if (portText.length > 5 || portText.any { it !in '0'..'9' }) return null
            val port = portText.toIntOrNull()?.takeIf { it in 1..65535 } ?: return null

            // Follow HQ's TXT precedence. Never fall back to the SRV host, IP or port.
            val tailnet = fields["tailnetdns"]?.trim()?.ifEmpty { null }
            val host = if (tailnet != null) {
                dnsHost(tailnet, ".ts.net")
            } else {
                val lan = fields["lanhost"]?.trim() ?: return null
                if (lan.length > 253) return null
                dnsHost(lan, ".local") ?: lan.takeIf(::isPrivateIPv4)
            } ?: return null
            val tls = fields["gatewaytls"]
            val secure = tailnet != null || tls == "1" || tls.equals("true", ignoreCase = true)
            val endpoint = if (secure && port == 443) host else "$host:$port"
            val title = displayName(fields["displayname"]) ?: displayName(name) ?: "OpenClaw Gateway"
            return NearbyGateway(title, endpoint, if (secure) "wss://$endpoint" else null)
        }

        private fun dnsHost(value: String, suffix: String): String? {
            if (value.any { it.code > 127 }) return null
            val host = value.removeSuffix(".").lowercase()
            if (host.length > 253 || !host.endsWith(suffix)) return null
            for (label in host.split('.')) {
                if (label.length !in 1..63 || label.first() == '-' || label.last() == '-' ||
                    label.any { it !in 'a'..'z' && it !in '0'..'9' && it != '-' }
                ) return null
            }
            return host
        }

        private fun isPrivateIPv4(value: String): Boolean {
            val parts = value.split('.')
            if (parts.size != 4) return false
            val octets = parts.map {
                if (it.length !in 1..3 || it.any { c -> c !in '0'..'9' } ||
                    (it.length > 1 && it.first() == '0')
                ) return false
                it.toInt().takeIf { n -> n <= 255 } ?: return false
            }
            return when (octets[0]) {
                10 -> true
                172 -> octets[1] in 16..31
                192 -> octets[1] == 168
                else -> false
            }
        }

        private fun displayName(value: String?): String? {
            if (value == null) return null
            val result = StringBuilder()
            var count = 0
            var index = 0
            while (index < value.length && count < 64) {
                val point = value.codePointAt(index)
                index += Character.charCount(point)
                if (Character.isSpaceChar(point) || point == 9 || point == 10 || point == 13) {
                    if (result.isEmpty() || result.last() == ' ') continue
                    result.append(' ')
                } else {
                    if (Character.isISOControl(point) || Character.getType(point) == Character.FORMAT.toInt() ||
                        point in 0xD800..0xDFFF
                    ) continue
                    result.appendCodePoint(point)
                }
                count++
            }
            return result.toString().trim().ifEmpty { null }
        }
    }
}
