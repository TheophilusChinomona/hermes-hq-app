package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class GatewayLabelTest {
    @Test fun nameIsLocalAndReadable() {
        assertEquals("Studio · QA", gatewayLabel(" Studio · QA  "))
        assertEquals("共同 🧪", gatewayLabel("共同 🧪"))
        assertEquals("🪴".repeat(64), gatewayLabel("🪴".repeat(64)))
        assertNull(gatewayLabel("G".repeat(65)))
    }

    @Test fun rejectsMisleadingOrSensitiveLabels() {
        for (value in listOf("", "  ", "\u200d", "\u2067hidden", "safe\u202etest", "QA\nServer",
            "http://example.invalid", "TOKEN = value", "Bearer sample", "api-key: sample", "sk-notrealexample")) {
            assertNull(gatewayLabel(value))
        }
    }
}
