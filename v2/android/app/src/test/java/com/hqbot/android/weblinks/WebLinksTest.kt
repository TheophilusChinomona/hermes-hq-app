package com.hqbot.android.weblinks

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebLinksTest {
    private val reply = WebLinkSource.CompletedReply
    private val guide = "https://www.garden.example.org/notes"
    private fun card(text: String) = checkNotNull(WebLinks.card(text, reply))

    @Test fun onlyOneBareHttpsAddressInItsOwnReplyParagraphGetsAnAutomaticCard() {
        val message = "First paragraph.\r\n \r\n  $guide  \r\n\r\n[See dates]($guide)\r\n\r\nLast paragraph."
        val links = WebLinks.parse(message, reply)
        assertEquals(2, links.size)
        assertEquals(WebLinkPresentation.AddressCard, links.first().presentation)
        assertEquals(guide, message.substring(links.first().start, links.first().endExclusive))
        assertEquals(WebLinkPresentation.Inline, links.last().presentation)
        assertEquals("See dates", links.last().inlineText)
        assertEquals("[See dates]($guide)", message.substring(links.last().start, links.last().endExclusive))
        assertNull(WebLinks.card(message, reply))
        assertEquals(guide, card("<$guide>").url)
        assertEquals(guide, card("   $guide   ").url)
    }

    @Test fun proseListsQuotesHeadingsAndSoftLineBreaksStayInline() {
        listOf(
            "Open $guide for the map.", "- $guide", "1. $guide", "> $guide", "# $guide",
            "Prior line\n$guide", "$guide\nNext line", "$guide\n$guide", "$guide $guide",
            "| $guide |", "($guide)", "$guide.", "**$guide**", "http://garden.example.org/notes",
            "https://localhost/notes", "https://127.0.0.1/v1/models", "https://printer.local/paper",
        ).forEach { text ->
            val links = WebLinks.parse(text, reply)
            assertTrue(text, links.isNotEmpty())
            assertFalse(text, links.any { it.isCard })
        }
    }

    @Test fun userAndStreamingMessagesAreAlwaysInlineAndKeepTheirLinks() {
        val text = "$guide\n\n[Day one]($guide/one)"
        for (source in listOf(WebLinkSource.UserMessage, WebLinkSource.StreamingReply)) {
            val links = WebLinks.parse(text, source, WebLinkPreferences.ReviewedTitles, WebLinkLabels.CardWhenAlone)
            assertEquals(listOf(guide, "$guide/one"), links.map { it.url })
            assertEquals(listOf(guide, "Day one"), links.map { it.inlineText })
            assertFalse(links.any { it.isCard })
        }
        assertTrue(WebLinks.parse(text, reply).first().isCard)
        assertTrue(WebLinks.parse(text, reply, WebLinkPreferences.InlineOnly).none { it.isCard })
    }

    @Test fun labeledCardsAreExplicitAndDoNotReplaceTheAuthorsWordsWithASiteTitle() {
        val text = "[Planting calendar]($guide)"
        val authored = WebLinks.parse(text, reply).single()
        assertEquals("Planting calendar", authored.label)
        assertEquals("Planting calendar", authored.inlineText)
        assertFalse(authored.isCard)
        val local = checkNotNull(WebLinks.card(text, reply, labels = WebLinkLabels.CardWhenAlone))
        assertEquals(WebLinkPresentation.LabelCard, local.presentation)
        assertEquals("Planting calendar", local.caption("Wrong title").title)
        assertEquals("garden.example.org", local.caption().subtitle)
        val sentence = WebLinks.parse("See $text now.", reply, labels = WebLinkLabels.CardWhenAlone)
        assertFalse(sentence.single().isCard)
        val misleading = WebLinks.parse("[https://other.example.org]($guide)", reply).single()
        assertEquals(guide, misleading.url)
        assertFalse(misleading.isCard)
    }

    @Test fun markdownBalancesParenthesesAndHandlesEscapesTitlesAnglesAndEntities() {
        val text = "[Part [one] &amp; two]($guide/Fern_(green) \"Overview\") • " +
            "[A \\] B](<$guide/blue%20fern> 'Note') • [Calendar]($guide/a\\(b\\)?x=1&amp;y=2)"
        val links = WebLinks.parse(text, reply)
        assertEquals(listOf("Part [one] & two", "A ] B", "Calendar"), links.map { it.label })
        assertEquals(listOf("$guide/Fern_(green)", "$guide/blue%20fern", "$guide/a(b)?x=1&y=2"), links.map { it.url })
        assertTrue(links.none { it.isCard })
    }

    @Test fun nakedLinksStopAtSentencePunctuationButKeepBalancedClosers() {
        val links = WebLinks.parse("($guide/Fern_(green)). $guide/map]，$guide/sun。$guide/soil!?", reply)
        assertEquals(listOf("$guide/Fern_(green)", "$guide/map", "$guide/sun", "$guide/soil"), links.map { it.url })
        assertTrue(links.none { it.isCard })
    }

    @Test fun fencedAndInlineExamplesImagesAndHtmlAreInert() {
        val ticks = "\u0060"
        val fence = ticks.repeat(4)
        val samples = listOf(
            "$fence kotlin\n\n$guide\n\n" + ticks.repeat(3) + "\n\n$guide\n\n$fence",
            "~~~\n\n$guide\n\n~~~", "    $guide", "\t$guide", "$ticks$guide$ticks",
            "![Map]($guide/cover.png)", "![View $guide]($guide/cover.png)",
            "<script>\n\n$guide\n\n</script>", "<!--\n\n$guide\n\n-->",
            "[ref]: $guide", "<img src=\"$guide\">", "[$guide](file:///notes)",
        )
        samples.forEach { assertTrue(it, WebLinks.parse(it, reply).isEmpty()) }
        val text = "$fence\n$guide\n$fence\n\n$guide"
        assertEquals(guide, WebLinks.parse(text, reply).single().url)
    }

    @Test fun unsupportedSchemesCredentialsAndMalformedDestinationsHaveNoTapCallback() {
        listOf(
            "file:///notes", "javascript:alert(1)", "intent://details", "data:text/plain,hello",
            "hermes://phone-call", "https://name@garden.example.org", "https://@garden.example.org",
            "https://garden.example.org/%0d%0a", "https://garden.example.org/%zz", "https:///missing",
            "https://garden.example.org\\@other.example.org", "https://garden.example.org/\u202ereversed",
        ).forEach { address ->
            assertTrue(address, WebLinks.parse("[Read]($address)", reply).isEmpty())
            assertNull(address, WebLinks.card(address, reply))
        }
    }

    @Test fun fallbackDecodesPathHidesQueryAndDoesNotRepeatTheHost() {
        val original = "https://www.garden.example.org/a%20b/%E6%97%A5%E6%9C%AC/?color=green#top"
        val link = card(original)
        assertEquals(original, link.url)
        assertEquals("garden.example.org/a b/日本…", link.fallback)
        assertEquals("Link, garden.example.org/a b/日本…", link.caption().spoken)
        assertNull(link.caption().subtitle)
        assertEquals("Link, Garden notes, garden.example.org", link.caption("Garden notes").spoken)
        assertEquals("garden.example.org", link.caption("garden.example.org.evil").subtitle)
        assertEquals("garden.example.org", card("https://www.garden.example.org/").fallback)
        assertEquals("garden.example.org:8443/notes", card("https://garden.example.org:8443/notes").fallback)
        assertEquals("garden.example.org/notes…", card("$guide#spring").fallback)
        assertFalse(link.toString().contains("color"))
    }

    @Test fun aPaymentApprovalHasAnExactLocalLabelAndNoExposedApprovalPath() {
        val address = "https://app.link.com/activity/approve/sample"
        val approval = card(address)
        assertEquals(WebLinkPresentation.ApprovalCard, approval.presentation)
        assertEquals("Approve in Link", approval.caption().title)
        assertEquals("app.link.com", approval.caption().subtitle)
        assertEquals(address, approval.url)
        assertEquals("Approve in Link", WebLinks.parse("Check $address today.", reply).single().inlineText)
        listOf(
            "$address/more", "https://app.link.com.other.example.org/activity/approve/sample",
            "https://app.link.com/activity/approve/%2e/sample", "https://app.link.com:8443/activity/approve/sample",
        ).forEach { assertFalse(it, card(it).presentation == WebLinkPresentation.ApprovalCard) }
    }

    @Test fun splittingDoesNotDuplicateACardOrDamageRelativeInlineOffsets() {
        val text = "See [the list]($guide/a).\n\n$guide\n\n  More [notes]($guide/b).\n\n$guide/c\n\nEnd."
        val blocks = WebLinks.blocks(text, reply)
        assertEquals(5, blocks.size)
        assertEquals(listOf(guide, "$guide/c"), blocks.filterIsInstance<WebLinkBlock.Card>().map { it.link.url })
        val runs = blocks.filterIsInstance<WebLinkBlock.Text>()
        assertEquals(listOf("See [the list]($guide/a).", "  More [notes]($guide/b).", "End."), runs.map { it.markdown })
        runs.forEach { run ->
            run.links.forEach { link ->
                assertEquals("[" + link.label + "](" + link.url + ")", run.markdown.substring(link.start, link.endExclusive))
            }
        }
        assertEquals(1, WebLinks.blocks(guide, reply).size)
        assertEquals(text, (WebLinks.blocks(text, reply, WebLinkPreferences.InlineOnly).single() as WebLinkBlock.Text).markdown)
    }

    @Test fun sizeLimitsFallBackToSourceText() {
        val long = guide + "a".repeat(2049)
        assertNull(WebLinks.card(long, reply))
        val message = "x".repeat(200_000) + "\n\n$guide"
        assertTrue(WebLinks.parse(message, reply).isEmpty())
        assertEquals(message, (WebLinks.blocks(message, reply).single() as WebLinkBlock.Text).markdown)
    }

    @Test fun malformedBracketsAndUnfinishedFencesCannotPromoteAnEmbeddedAddress() {
        val nested = "[".repeat(4_096) + "Calendar]($guide)"
        val embedded = WebLinks.parse(nested, reply).single()
        assertEquals("Calendar", embedded.label)
        assertFalse(embedded.isCard)
        assertTrue(WebLinks.parse("~~~example\n\n$guide\n\n", reply).isEmpty())
        assertEquals(guide, WebLinks.parse("~~~example\n\n$guide\n~~~\n\n$guide", reply).single().url)
    }

    @Test fun manualHttpLinksKeepTheirInsecureSchemeEvenWhenTheQueryIsHidden() {
        val source = "http://garden.example.org/notes?view=sample"
        val link = WebLinks.parse(source, WebLinkSource.UserMessage).single()
        assertEquals("http://garden.example.org/notes…", link.inlineText)
        assertEquals(source, link.url)
        assertFalse(link.isCard)
    }

    @Test fun unknownDeviceValuesAndLegacyBooleansCannotAuthorizeReads() {
        listOf(null, "", "true", "enabled", "1", "public-titles-reviewed-v0", "ReviewedTitles").forEach {
            assertEquals(WebLinkPreferences.LocalCards, WebLinkPreferences.fromDeviceValue(it))
        }
        WebLinkPreferences.entries.forEach {
            assertEquals(it, WebLinkPreferences.fromDeviceValue(it.deviceValue))
        }
    }
}
