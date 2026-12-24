package com.hqbot.android.speech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechTextTest {
    private fun rejected(input: String, expected: String) {
        val problem = runCatching { readableSpeech(input) }.exceptionOrNull()
        assertTrue(problem is SpeechProblem)
        assertEquals(expected, (problem as SpeechProblem).notice)
    }

    @Test fun keepsProseAndLinkLabelsButDropsDestinationsCodeAttachmentsAndEmoji() {
        val input = """
            # The garden:

            - A **paper** bird visited [the pond](https://example.com/map_(v2) "map").
            - Its name is `Lark`. 🌱
            ```kotlin
            println("hidden")
            ```
            ::preview{file="notes.md"}
            MEDIA:garden.png
            ![cover](https://example.com/cover.png)
            ~~Done~~.
        """.trimIndent()
        assertEquals("The garden. A paper bird visited the pond. Its name is Lark. Done.", readableSpeech(input))
    }

    @Test fun readsOnlyTableHeadersAndHandlesQuotedTables() {
        assertEquals("Day, Color. The plan is ready.", readableSpeech(
            "> | Day | Color |\r\n> | :--- | ---: |\r\n> | First | Yellow |\r\nThe plan is ready."
        ))
        assertEquals("Name, Pattern. End.", readableSpeech(
            "Name | Pattern\n--- | ---\nLark | Blue\nReed | Green\nEnd."
        ))
        assertEquals("A | B", readableSpeech("A | B"))
    }

    @Test fun paragraphsArePunctuatedWithoutSplittingHyphenatedLineWraps() {
        assertEquals("A paper lantern. It was bright! A final note", readableSpeech(
            "A pa-\nper lantern\n\nIt was bright!\r\n\r\nA final note"
        ))
        assertEquals("All done.", readableSpeech("Thinking... All done."))
    }

    @Test fun nestedThoughtsAndUnfinishedBlocksAreNeverExposed() {
        assertEquals("Visible. End.", readableSpeech(
            "Visible. <think>omit <analysis>nested</analysis> tail</think> <!-- private --> End."
        ))
        assertEquals("Public.", readableSpeech("Public. <reasoning>unfinished"))
        assertEquals("Public.", readableSpeech("Public. ~~~\nunfinished"))
        assertEquals("Public.", readableSpeech("<tool_call>internal action</tool_call>Public."))
        rejected("Uncertain </analysis> result.", PRIVATE_WORDS)
        rejected("<think>unfinished</reasoning>", PRIVATE_WORDS)
        rejected("Visible.\n[system note] hidden", PRIVATE_WORDS)
    }

    @Test fun noAudioForEmptyCodeOnlyOrSilentReplies() {
        for (value in listOf("", "  ", "🦉", "[NO_REPLY]", "**[NO_REPLY]**", "HEARTBEAT_OK", "```\nexample\n```",
            "https://example.com/example", "<analysis>scratch</analysis>", "MEDIA:sample.wav")) {
            rejected(value, NO_WORDS)
        }
    }

    @Test fun attachmentsSchedulerContextAndEmbeddedMachineNotesStayOutOfSpeech() {
        val raw = "Ready. MEDIA:\"/demo/paper bird.wav\"\n@file:example.md\n" +
            "[Preview: image](#preview)\n## Run Context\nInternal task details."
        assertEquals("Ready.", readableSpeech(raw))
        rejected("Caption. [Runtime note: hidden]", PRIVATE_WORDS)
        rejected("> [System: hidden]", PRIVATE_WORDS)
        rejected("Visible. <think unfinished", PRIVATE_WORDS)
        rejected("Pass\u200bword: [hidden]", PRIVATE_WORDS)
    }

    @Test fun rejectsSensitiveProseBeforeAnyPartIsSynthesized() {
        rejected("Safe words. ".repeat(250) + "Passcode: [hidden]", PRIVATE_WORDS)
        rejected("A note. **Password**: [hidden]", PRIVATE_WORDS)
        rejected("Password:\n[hidden]", PRIVATE_WORDS)
        rejected("One.\u202eTwo.", PRIVATE_WORDS)
        rejected("a".repeat(MAX_REPLY + 1), "Choose a shorter reply to read aloud.")
    }

    @Test fun recoverySeparatesWholeSentencesWithClosersAndCjkPunctuation() {
        val text = "A first sample. “Another sample!” Last sample. 一度。続く？完了！"
        assertEquals(
            listOf("A first sample.", "“Another sample!”", "Last sample.", "一度。", "続く？", "完了！"),
            splitSpeech(text, LOCAL_PART, oneSentence = true)
        )
        assertEquals(listOf("Use 1.25 times.", "Then stop."),
            splitSpeech("Use 1.25 times. Then stop.", LOCAL_PART, oneSentence = true))
    }

    @Test fun longRepliesKeepEveryWordAndRespectBothPartLimits() {
        val raw = "A lantern floated past the pier. A paper bird landed beside it! ".repeat(350).trim()
        val text = readableSpeech(raw)
        assertTrue(text.length > 10_000)
        for (limit in listOf(LOCAL_PART, GATEWAY_PART)) {
            val parts = splitSpeech(text, limit)
            assertTrue(parts.size > 1)
            assertTrue(parts.all { it.isNotBlank() && it.length <= limit })
            assertEquals(raw, parts.joinToString(" "))
        }
    }

    @Test fun splitsLongUnbrokenTokensWithoutBreakingSurrogatesOrCombiningMarks() {
        val text = "ab𐐀e\u0301".repeat(250)
        val parts = splitSpeech(text, 17)
        assertTrue(parts.all { it.length in 1..17 })
        assertFalse(parts.any { it.last().isHighSurrogate() || it.first().isLowSurrogate() || it.first() == '\u0301' })
        assertEquals(text, parts.joinToString(""))
        assertEquals(listOf("one two", "three"), splitSpeech("one two three", 8))
    }

    @Test fun resumeOffsetsAreRelativeToTheCurrentUtteranceAndBoundsChecked() {
        val text = "a 𐐀 note."
        assertEquals(2, speechCheckpoint(text, 2, 0, 2))
        assertEquals(5, speechCheckpoint(text, 2, 3, 7))
        assertNull(speechCheckpoint(text, 2, 1, 2))
        assertNull(speechCheckpoint(text, 2, -1, 2))
        assertNull(speechCheckpoint(text, 2, 4, 4))
        assertNull(speechCheckpoint(text, 2, 2, Int.MAX_VALUE))
        assertNull(speechCheckpoint(text, 99, 0, 1))
    }
}
