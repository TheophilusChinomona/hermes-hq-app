package com.hqbot.android.nearby

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NearbyAdvertisementTest {
    private fun parse(vararg fields: Pair<String, String>, name: String = "Studio") =
        NearbyGateway.parse(OPENCLAW_SERVICE, name, fields.associate { it.first to it.second.encodeToByteArray() })

    @Test fun restrictsServiceTypeIncludingAndroidResolutionSpelling() {
        for (type in listOf(OPENCLAW_SERVICE, "_OPENCLAW-GW._TCP.", "._openclaw-gw._tcp")) {
            assertTrue(type, isOpenClawType(type))
        }
        for (type in listOf(null, "", "_http._tcp", "_openclaw-gw._udp", "_openclaw._tcp",
            "_openclaw-gw._tcp.evil", "x_openclaw-gw._tcp", "_openclaw-gw._tcp..")) {
            assertFalse(isOpenClawType(type))
            assertNull(NearbyGateway.parse(type, "Studio", mapOf("lanHost" to "hq.local".encodeToByteArray())))
        }
    }

    @Test fun usesOnlyExplicitTxtHostAndIosDefaults() {
        assertNull(parse())
        assertNull(parse("host" to "hq.local", "port" to "443", "tls" to "true"))
        assertNull(parse("displayName" to "hq.local", "gatewayTls" to "true"))
        val local = parse("LANHOST" to "  Studio.Local. ", "gatewayTLS" to "TrUe")!!
        assertEquals("wss://studio.local:18789", local.reviewAddress)
        assertEquals("Studio", local.name)
        assertEquals(
            "wss://studio.local",
            parse("lanHost" to "studio.local", "gatewayTls" to "1", "gatewayPort" to "443")?.reviewAddress,
        )
        assertEquals(
            "wss://node.tail.ts.net:18789",
            parse("lanHost" to "hq.local", "tailnetDns" to " Node.Tail.TS.NET. ", "gatewayPort" to " ")?.reviewAddress,
        )
        assertEquals("wss://node.ts.net", parse("tailnetDns" to "node.ts.net", "gatewayPort" to "443")?.reviewAddress)
    }

    @Test fun tailnetMustBeWellFormedAndAnInvalidClaimCannotFallBackToLan() {
        for (host in listOf(
            "ts.net", ".ts.net", "unrelated.net", "tailts.net", "hq.ts.net.example",
            "a..ts.net", "node.ts.net..", "node.ts.net:443", "hq.ts.net?x", "bad_name.ts.net",
            "-hq.ts.net", "hq-.ts.net", "K.ts.net", "x".repeat(64) + ".ts.net",
            ("x".repeat(62) + ".").repeat(4) + "ts.net",
        )) assertNull(host, parse("tailnetDns" to host, "lanHost" to "valid.local", "gatewayTls" to "1"))
    }

    @Test fun acceptsOnlyStrictRfc1918OrDotLocalForLan() {
        for (host in listOf(
            "10.0.0.1", "10.255.255.255", "172.16.0.0", "172.31.255.255",
            "192.168.1.2", "studio-2.local", "a.b.local", "x".repeat(63) + ".local",
        )) {
            assertEquals("wss://$host:18789", parse("lanHost" to host, "gatewayTls" to "1")?.reviewAddress)
        }
        for (host in listOf(
            "", "localhost", "127.0.0.1", "169.254.1.2", "::1", "[fc00::1]", "0.0.0.0",
            "172.15.255.255", "172.32.0.0", "192.169.0.1", "100.64.0.1", "8.8.8.8",
            "010.0.0.1", "10.000.0.1", "10.1", "10.256.1.1", "10.1.1.1.", "10.-1.1.1",
            "hq.local.evil", "hq.ts.net", ".local", "hq..local", "a_b.local", "a-.local",
            "-a.local", "hq.local..", "x".repeat(64) + ".local", "h\u0000q.local", "h\u202Eq.local",
            "https://hq.local", "user@hq.local", "hq.local:81", "hq.local/path", "hq.local#fragment",
            "hq.local?token=x", "a%2elocal", "bad\\host.local", "a b.local", "é.local",
        )) assertNull(host, parse("lanHost" to host, "gatewayTls" to "1"))
    }

    @Test fun portIsBoundedAsciiDecimalAndNeverAnAuthorityFragment() {
        for (port in listOf("0", "-1", "+1", "1.5", "12:34", "65536", "100000", "000001", "１２", "1/path", "8\n9")) {
            assertNull(port, parse("tailnetDns" to "studio.ts.net", "gatewayPort" to port))
        }
        for (port in listOf("1", "65535", "18789")) {
            assertEquals("wss://studio.ts.net:$port",
                parse("tailnetDns" to "studio.ts.net", "gatewayPort" to " $port ")?.reviewAddress)
        }
    }

    @Test fun cleartextCannotBecomeSelectableThroughPortOrOtherTxtFields() {
        for (flag in listOf("", "0", "false", "yes", " 1", "TRUE ", "2")) {
            val row = parse(
                "lanHost" to "maple.local", "gatewayPort" to "443", "gatewayTls" to flag,
                "gatewayTlsSha256" to "ignored", "accessKey" to "ignored", "url" to "wss://other.local",
            )!!
            assertEquals("maple.local:443", row.endpoint)
            assertNull(row.reviewAddress)
        }
        val secure = parse("lanHost" to "maple.local", "gatewayTls" to "1",
            "token" to "ignored", "path" to "/ignored", "tlsPin" to "ignored")!!
        assertEquals("wss://maple.local:18789", secure.reviewAddress)
    }

    @Test fun stripsInvisibleFormattingAndBoundsNamesWithoutSplittingSurrogates() {
        val row = parse("lanHost" to "hq.local", "displayName" to "  One \r\n Two\u0000\u0085 \tThree\u202E\u2066\u200D  ")!!
        assertEquals("One Two Three", row.name)
        assertEquals("Fallback", parse("lanHost" to "hq.local", "displayName" to "\uFEFF", name = "Fallback")?.name)
        assertEquals("OpenClaw Gateway", parse("lanHost" to "hq.local", name = "\u2066\u202E")?.name)
        val expected = "a".repeat(63) + "🌿"
        assertEquals(expected, parse("lanHost" to "hq.local", "displayName" to expected + "hidden")?.name)
    }

    @Test fun rejectsAmbiguousAndMalformedRecordsWithoutDecodingUnknownValues() {
        val record = mapOf("lanHost" to "hq.local".encodeToByteArray())
        val invalid = byteArrayOf(0xc3.toByte(), 0x28)
        fun decode(key: String, value: ByteArray?) =
            NearbyGateway.parse(OPENCLAW_SERVICE, "HQ", record + (key to value))
        assertNull(decode("LANHOST", "other.local".encodeToByteArray()))
        assertNull(decode("tailnetDns", invalid))
        assertNull(decode("gatewayTls", null))
        assertNull(decode("gatewayPort", ByteArray(256)))
        assertEquals("hq.local:18789", decode("opaqueUnknownField", invalid)?.endpoint)
        assertNull(NearbyGateway.parse(OPENCLAW_SERVICE, "HQ", record + (1..65).associate { "x$it" to byteArrayOf() }))
        assertNull(NearbyGateway.parse(OPENCLAW_SERVICE, "x".repeat(256), record))
    }
}
