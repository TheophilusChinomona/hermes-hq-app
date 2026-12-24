package com.hqbot.android.profilebackup

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.InputStream

class BackupJsonTest {
    @Test fun everyPortableFieldRoundTripsInTheUnwrappedHermesShape() {
        val data = file(
            """
            {
                "display":{"theme":"light","show_reasoning":true,"personality":"technical","resume_last_session":true},
                "agent":{"image_input_mode":"auto","reasoning_effort":"medium","clarify_timeout":0,
                         "max_turns":90,"tool_use_enforcement":"auto"},
                "model_context_length":0,
                "compression":{"enabled":true,"threshold":0.5,"target_ratio":0.2,"protect_last_n":20},
                "memory":{"memory_enabled":true,"user_profile_enabled":false,"memory_char_limit":2200,"user_char_limit":1375},
                "file_read_max_chars":100000,
                "tool_output":{"max_bytes":50000,"max_lines":2000,"max_line_length":2000},
                "toolsets":["hermes-cli","web","memory"],
                "platform_toolsets":{"cli":[],"gui":["files"]},
                "approvals":{"mode":"manual","timeout":60,"mcp_reload_confirm":true},
                "checkpoints":{"enabled":true}
            }
            """.trimIndent(),
        )
        assertEquals(Setting.entries.toSet(), data.values.keys)
        assertEquals(0, data.skipped)
        assertEquals(data, decodeSettings(encodeSettings(data.values)))
        assertEquals(PortableValue.Flag(false), Setting.Enforcement.decode(false))
        assertEquals("Automatic (0)", Setting.Window.describe(data.values.getValue(Setting.Window)))
    }

    @Test fun compatibleBareRecordsRoundTripOnlySelectedLeaves() {
        val raw = fictionalRecord()
        val safe = projectSettings(raw)
        val bytes = encodeSettings(safe.values)
        val text = bytes.decodeToString()
        val restored = decodeSettings(bytes)
        assertEquals(safe.values, restored.values)
        assertEquals(0, restored.skipped)
        assertTrue(safe.skipped > 0)
        for (forbidden in listOf(
            "omitted-demo", "api_key", "token", "providers", "mcp_servers", "model", "service_tier",
            "device_id", "ui_meta", "chats", "fictional", "bots", "sessions", "Otto", "profile_id",
        )) assertFalse(forbidden, text.contains(forbidden))
        val record = JSONObject(text)
        assertFalse(record.has("config"))
        assertFalse(record.has("format"))
        assertEquals("light", record.getJSONObject("display").getString("theme"))
        assertEquals("terminal", record.getJSONArray("toolsets").getString(0))
        assertEquals(90, record.getJSONObject("agent").getInt("max_turns"))
        assertEquals(0.5, record.getJSONObject("compression").getDouble("threshold"), 0.0)
        assertEquals("omitted-demo", raw.getJSONObject("model").getString("api_key"))
        assertTrue(buildReview(Operation.Import, safe, restored).rows.isEmpty())
    }

    @Test fun iosPlaceholdersConnectorArgumentsAndUnknownBranchesStayOut() {
        val data = file(
            """
            {
              "display":{"personality":"«left out of this export»","show_reasoning":false,"theme":"***"},
              "agent":{"max_turns":"«redacted…»","reasoning_effort":"[hidden]"},
              "approvals":{"mode":"smart","mcp_reload_confirm":"••••"},
              "model":{"api_key":"omitted-demo","base_url":"https://example.invalid/?code=omitted-demo"},
              "mcp_servers":{"notes":{"env":{"ANY":"omitted-demo"},"args":["--token","omitted-demo"]}},
              "fallback_providers":[{"name":"omitted-demo","api_key":"«left out of this export»"}],
              "credentials":{"auth":"omitted-demo"},"command_allowlist":["omitted-demo"],
              "login":"omitted-demo","session_cookies":["omitted-demo"],"profiles":["omitted-demo"],
              "future":{"nested":{"display":{"theme":"light"}}}
            }
            """.trimIndent(),
        )
        assertEquals(setOf(Setting.Reasoning, Setting.ApprovalMode), data.values.keys)
        assertFalse(data.toString().contains("omitted-demo"))
        assertFalse(encodeSettings(data.values).decodeToString().contains("omitted-demo"))
        assertTrue(data.unavailable.containsAll(listOf(Setting.Personality, Setting.Theme, Setting.Steps)))
    }

    @Test fun unrecognizedIdentifiersCannotReachOutputOrBecomeAnEmptyList() {
        val record = JSONObject(
            """{"display":{"personality":"omitted-demo","theme":"dark"},"toolsets":["web","omitted-demo"]}""",
        )
        val exported = projectSettings(record)
        assertEquals(setOf(Setting.Theme), exported.values.keys)
        val source = file(record.toString())
        assertEquals(setOf(Setting.Theme), source.values.keys)
        assertEquals(setOf(Setting.Personality, Setting.Tools), source.unavailable)
        val preview = buildReview(Operation.Import, projectSettings(fictionalRecord()), source)
        assertEquals(setOf(Setting.Theme), preview.fields)
        assertFalse(preview.rows.toString().contains("omitted-demo"))
        val clear = file("""{"toolsets":[]}""")
        val locked = buildReview(Operation.Import, exported, clear)
        assertTrue(locked.rows.isEmpty())
        assertEquals(setOf(Setting.Tools), locked.unavailable)
        assertEquals(1, locked.skipped)
    }

    @Test fun missingEmptyNullAndDuplicatesAreDifferent() {
        val current = projectSettings(fictionalRecord())
        val empty = file("""{"toolsets":[]}""")
        val omitted = file("""{"display":{"theme":"dark"}}""")
        val clear = buildReview(Operation.Import, current, empty).rows.single()
        assertTrue(clear.clearsList)
        assertEquals(listOf("terminal", "web", "memory"), clear.removed)
        assertTrue(clear.added.isEmpty())
        assertEquals("None (empty list)", clear.setting.describe(clear.after))
        assertEquals(0, settingsObject(empty.values).getJSONArray("toolsets").length())
        assertEquals(setOf(Setting.Theme), buildReview(Operation.Import, current, omitted).fields)
        assertTrue(buildReview(Operation.Import, empty, empty).rows.isEmpty())
        listOf("null", "false", "{}", "\"web\"", "[null]", "[\"web\",true]", "[\"web\",\"web\"]", "[\"\"]")
            .forEach { value -> expectFailure(Problem.InvalidFile) { file("{\"toolsets\":" + value + "}") } }
    }

    @Test fun strictTypesAndBoundsNeverCoerceOrRound() {
        val data = file(
            """{"display":{"show_reasoning":true,"personality":""},"agent":{"max_turns":1e2,"clarify_timeout":0},"model_context_length":64000,"compression":{"threshold":0.25}}""",
        )
        assertEquals(PortableValue.Whole(100), data.values[Setting.Steps])
        assertEquals(PortableValue.Fraction(0.25), data.values[Setting.Threshold])
        assertEquals(PortableValue.Choice(""), data.values[Setting.Personality])
        val malformed = listOf(
            """{"display":{"show_reasoning":"true"}}""",
            """{"display":{"theme":"unexpected"}}""",
            """{"agent":{"max_turns":"1"}}""",
            """{"agent":{"max_turns":1.000000000000000001}}""",
            """{"agent":{"max_turns":-1}}""",
            """{"agent":{"max_turns":1.5}}""",
            """{"agent":{"max_turns":2147483648}}""",
            """{"agent":{"max_turns":0}}""",
            """{"agent":{"image_input_mode":"automatic"}}""",
            """{"compression":{"target_ratio":0.0000001}}""",
            """{"compression":{"threshold":1.01}}""",
            """{"model_context_length":63000}""",
            """{"agent":null,"toolsets":[]}""",
            """{"display.theme":"light","toolsets":[]}""",
        )
        malformed.forEach { input -> expectFailure(Problem.InvalidFile) { file(input) } }
    }

    @Test fun wrongEnvelopesAndForeignFilesDoNotEnterAReview() {
        listOf(
            """{"format":"hq-bot.preferences","version":1,"preferences":{},"toolsets":[]}""",
            """{"version":100,"display":{"theme":"light"}}""",
            """{"config":{"toolsets":[]},"toolsets":[]}""",
            """{"schema":"future","toolsets":[]}""",
            """{"workspacePins":[],"toolsets":[]}""",
        ).forEach { input -> expectFailure(Problem.WrongFormat) { file(input) } }
        listOf(
            """{"profiles":["ivy"],"bots":[],"chats":[]}""",
            """{"toolsets":["custom-demo"]}""",
            """{"provider":{"name":"fictional"},"future":true}""",
        ).forEach { input -> expectFailure(Problem.NoPortableFields) { file(input) } }
    }

    @Test fun strictSyntaxEvenInOmittedData() {
        listOf(
            "", "  ", "{}", "[]", "true", "null", """{"toolsets":[]} tail""",
            """{"toolsets":[]}{ "toolsets":[] }""", """{'toolsets':[]}""", """{toolsets:[]}""",
            """{"toolsets":[],}""", """{"toolsets":[,]}""", """{"toolsets":["web",]}""",
            """{"toolsets":[]/* comment */}""", """{"toolsets":[],"toolsets":["web"]}""",
            """{"toolsets":[],"tool\u0073ets":[]}""", """{"toolsets":[],"extra":{"a":1,"a":2}}""",
            """{"toolsets":[],"a":1e9999}""", """{"toolsets":[],"a":NaN}""", """{"toolsets":[],"a":+1}""",
            """{"toolsets":[],"a":01}""", """{"toolsets":[],"a":1.}""", """{"toolsets":[],"a":.5}""",
            """{"toolsets":[],"a":"\uD800"}""", """{"toolsets":[],"a":"\uDFFF"}""",
            """{"toolsets":[],"a":"\x33"}""", """{"toolsets":[],"a":"\u12"}""",
            """{"toolsets":[],"unknown":{"__proto__":{}}}""",
            """{"toolsets":[],"extra":[{"constructor":null}]}""", """{"toolsets":[],"prototype":42}""",
            """{"toolsets":[],"bad\u0000key":42}""", """{"toolsets":[],"":42}""",
            "{\"toolsets\":[],\"more\":\"bad\ntext\"}",
            "{\"toolsets\":[],\"" + "a".repeat(513) + "\":1}",
        ).forEach { input -> expectFailure(Problem.InvalidFile) { file(input) } }
        val valid = "\uFEFF" + """{"tool\u0073ets":["web"],"extra":"\uD83D\uDC8E \t\n\\\/\""}"""
        assertEquals(PortableValue.Groups(listOf("web")), file(valid).values[Setting.Tools])
        val invalid = "{\"toolsets\":[],\"x\":\"".encodeToByteArray() +
            byteArrayOf(0xC3.toByte(), 0x28) + "\"}".encodeToByteArray()
        expectFailure(Problem.InvalidFile) { decodeSettings(invalid) }
    }

    @Test fun sizeDepthAndNodeBudgetsApplyBeforePlanning() {
        val start = """{"toolsets":[]}"""
        val large = start.padEnd(MAX_FILE_BYTES).encodeToByteArray()
        assertEquals(1, decodeSettings(large).values.size)
        assertArrayEquals(large, readBounded(ByteArrayInputStream(large)))
        expectFailure(Problem.TooLarge) { decodeSettings(large + 0.toByte()) }
        expectFailure(Problem.TooLarge) { readBounded(ByteArrayInputStream(large + 0.toByte())) }
        expectFailure(Problem.InvalidFile) {
            file("{\"toolsets\":[],\"other\":" + "[".repeat(60) + "0" + "]".repeat(60) + "}")
        }
        expectFailure(Problem.InvalidFile) {
            file("{\"toolsets\":[],\"other\":[" + "0,".repeat(MAX_NODES) + "0]}")
        }
        val stopped = object : InputStream() {
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int = 0
        }
        expectFailure(Problem.DocumentRead) { readBounded(stopped) }
    }

    @Test fun writerRejectsInventedValuesEvenWhenGivenAValidFieldName() {
        expectFailure(Problem.InvalidFile) { encodeSettings(mapOf(Setting.Theme to PortableValue.Choice("omitted-demo"))) }
        expectFailure(Problem.InvalidFile) { encodeSettings(mapOf(Setting.Tools to PortableValue.Groups(listOf("custom-demo")))) }
        expectFailure(Problem.InvalidFile) { encodeSettings(mapOf(Setting.Reasoning to PortableValue.Whole(1))) }
        expectFailure(Problem.EmptySelection) { encodeSettings(emptyMap()) }
    }
}
