package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class SetupGuideTest {
    @Test fun navigatingToAnEarlierStepDiscardsTheLoop() {
        val steps = listOf("welcome", "new", "find", "where", "mac")
        assertEquals(steps + "mac-run", setupParents(steps, "mac-run", "mac-connect"))
        assertEquals(steps.take(2), setupParents(steps, "mac-run", "find"))
        assertTrue(setupParents(steps, "mac-run", "welcome").isEmpty())
        assertEquals(steps, setupParents(steps, "mac-run", "mac-run"))
    }

    @Test fun eachComputerChoiceHasADistinctPathToTheAddress() {
        val pages = listOf("advanced", "new", "find", "where", "windows", "manual", "update") +
            listOf("mac", "linux").flatMap { listOf(it, it + "-run", it + "-connect") }
        for (page in pages) assertFalse(setupHeading(page).isNullOrBlank())
        for (page in listOf("cloud", "ssh", "address", "saved", "guide", "welcome")) assertNull(setupHeading(page))
    }

    @Test fun progressAndInstructionsMatchTheSelectedPlatform() {
        for (platform in listOf("mac", "linux")) {
            assertEquals(1 to 3, setupProgress(platform))
            assertEquals(2 to 3, setupProgress(platform + "-run"))
            assertEquals(3 to 3, setupProgress(platform + "-connect"))
        }
        assertEquals(1 to 2, setupProgress("windows-link"))
        assertEquals(2 to 2, setupProgress("windows"))
        assertNull(setupProgress("manual"))
        for (step in listOf("manual", "windows")) {
            val words = setupInstructions(step, false)
            assertEquals(words, setupInstructions(step, true))
            assertTrue(words.contains(SETUP_GUIDE))
            assertFalse(words.contains("connect.sh"))
            assertFalse(words.contains("--private"))
        }
        for ((i, item) in manualConnectionSteps.withIndex()) {
            assertTrue(setupInstructions("manual", false).contains((i + 1).toString() + ". " + item))
        }
    }

    @Test fun privateNetworkIsExplicitAndRequestNeedsConfirmation() {
        for (limited in listOf(false, true)) {
            val command = setupText(limited, false)
            val message = setupText(limited, true)
            assertEquals(limited, command.contains("--private"))
            assertEquals(limited, message.contains("--private"))
            assertTrue(command.startsWith("curl -fsSL https://raw.githubusercontent.com/mrcharlesiv/hermes-hq/"))
            assertFalse(command.contains("--agent"))
            assertTrue(message.contains("--agent"))
            assertTrue(message.contains("wait for my confirmation"))
        }
    }
}
