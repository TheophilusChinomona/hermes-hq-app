package com.hqbot.android

import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.assertion.ViewAssertions.matches
import androidx.test.espresso.matcher.ViewMatchers.isAssignableFrom
import androidx.test.espresso.matcher.ViewMatchers.isDisplayed
import androidx.test.espresso.matcher.ViewMatchers.withText
import org.hamcrest.Matchers.allOf

/** Markwon renders the assistant's formatted answer in a native TextView inside the Compose list. */
internal fun ComposeTestRule.assertVisibleReply(answer: String) {
    waitForIdle()
    onView(allOf(isAssignableFrom(ReplyTextView::class.java), withText(answer))).check(matches(isDisplayed()))
}
