package com.hqbot.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CommandPickerTest {
    @Test fun namesAndEmptyDrawerAreDistinctFromPathsOrOrdinaryMessages() {
        assertEquals("/help", commandName(" /COMMANDS help "))
        assertEquals("/bg", commandName("/background Check"))
        assertEquals("/queue", commandName("/q next"))
        assertEquals("/", commandPrefix("/"))
        assertEquals("/he", commandPrefix("/He"))
        for (input in listOf("/help ", "/status text", "go /help", "//help", "/tmp/space", "/a?x", "")) {
            assertNull(input, commandPrefix(input))
        }
        assertEquals(SideKind.BACKGROUND, parseSideRequest("/background Check", false)?.kind)
        assertNull(parseSideRequest("/background Check", true))
    }

    @Test fun favoritesAreDistinctScopedAndAvailableOnTheCurrentGateway() {
        val stars = listOf("/usage", "/status", "/report", "/missing", "/status")
        val expected = mapOf(
            Engine.OPENCLAW to listOf("/status"),
            Engine.HERMES to listOf("/usage", "/status"),
            Engine.DEMO to listOf("/usage", "/status", "/report"),
        )
        expected.forEach { (engine, shown) ->
            val items = ComposerCatalog.read(engine)
            assertEquals(shown, items.starred(stars).map { it.name })
            assertEquals("/help", items.matches("/HE").first().name)
            assertTrue(items.entries.all { item -> item.name in sampleCommands == (engine == Engine.DEMO && item.section == "Try a sample") })
        }
    }

    @Test fun gatewayMetadataControlsVisibilityCanonicalNamesAndAllowedArguments() {
        val data = JSONObject("""{
            "categories":[{"name":"Plugins","pairs":[["/brief","A short report"],["/private","hidden"],
                ["/blocked","disabled"],["/old","retired"],["/alias","alias"],["/missing","untyped"],
                ["/cli","terminal only"],["/status","override"],["/x/y","invalid"]]}],
            "pairs":[["/brief","duplicate"],["/book_marks","Books"]],
            "canon":{"alias":"brief"},"retired":{"/old":"Use something else"},
            "plugin_busy_commands":["book-marks"],
            "commands":{
              "brief":{"slash_exec":true,"argument_mode":"options","desktop_subcommands":["show","list"]},
              "book_marks":{"slash_exec":true},"private":{"slash_exec":true,"desktop":"hidden"},
              "old":{"slash_exec":true},"alias":{"slash_exec":true},"cli":{"slash_exec":true,"desktop":"terminal"},
              "blocked":{"slash_exec":false},"/status":{"slash_exec":true},"x/y":{"slash_exec":true}
            }
        }""")
        val catalog = ComposerCatalog.read(Engine.HERMES, data)
        assertEquals(listOf("/brief", "/book_marks"), catalog.entries.filter { it.gateway }.map { it.name })
        val brief = catalog.find("/brief")!!
        assertTrue(brief.validArgument("show summary"))
        assertFalse(brief.validArgument("change"))
        assertTrue(brief.acceptsText)
        assertFalse(brief.busy)
        assertTrue(catalog.find("/book_marks")!!.busy)
        assertFalse(catalog.find("/status")!!.gateway)
        assertTrue(ComposerCatalog.read(Engine.OPENCLAW, data).entries.none { it.gateway })
    }

    @Test fun directivesOnlyOfferVisibleDraftsAndNeverFollowAliases() {
        val answer = commandResponse("/sample", obj("directive" to obj("type" to "send", "message" to "Review me")))
        assertEquals("Review me", answer.draft)
        assertTrue(answer.text.contains(answer.draft))
        val alias = commandResponse("/sample", obj("type" to "alias", "target" to "/something"))
        assertEquals("", alias.draft)
        assertFalse(alias.text.contains("/something"))
    }
}
