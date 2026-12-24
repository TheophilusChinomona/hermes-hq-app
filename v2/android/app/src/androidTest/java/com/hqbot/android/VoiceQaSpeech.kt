package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONObject
import org.junit.Assert.*

private fun VoiceQaWorkflows.reader(bot: String) {
    demo()
    await(hasTestTag("speech.settings"))
    await(hasText("Voice for $bot"))
    await(hasText("Silent demo with fictional voices and outputs. No account or audio is used."))
    await(hasText("4 fictional voices available."))
}

private fun VoiceQaWorkflows.chooseVoice(voice: String, speed: Double) {
    tap("Android voice")
    val choice = hasText(voice, substring = true) and hasClickAction()
    await(dialog and hasScrollToIndexAction()).performScrollToNode(choice)
    click(dialog and choice)
    focused()
    await(hasText("Android voice") and hasText(voice, substring = true))
    tap("Speaking speed")
    inDialog("$speed×")
    await(hasText("Speaking speed") and hasText("$speed×"))
}

private fun VoiceQaWorkflows.verifyVoice(profile: String, voice: String, speed: Double) {
    val saved = JSONObject(read { prefs.child(BOT_SPEECH).getString(profile) })
    assertTrue(saved.getBoolean("demo"))
    assertEquals("fictional", saved.getString("engine"))
    assertEquals(voice, saved.getString("voice"))
    assertEquals(speed, saved.getDouble("speed"), 0.0)
    assertFalse(saved.getBoolean("allowHermesSpeech"))
    assertFalse(saved.getBoolean("continueOnDevice"))
}

internal fun VoiceQaWorkflows.voiceModelChoice() {
    fun choose(engine: String) {
        tag("voice.engine." + engine)
        focused()
        ui.waitUntil(5_000) { ui.onAllNodesWithTag("voice.engine.picker").fetchSemanticsNodes().isEmpty() }
    }
    fun botModel(engine: String) {
        tag("chat.title")
        tag("bot.tab.SETTINGS")
        tap("Voice Model on This Device")
        choose(engine)
        icon("Back")
        restored()
    }
    search("Voice Model", "chained")
    tap("Voice Model")
    choose("chained")
    tag("tab-bots")
    restored()
    botModel("gpt-live")
    assertEquals(VoiceEngine.Gpt, read { prefs.preferredVoice("default") })
    assertEquals(VoiceEngine.Standard, read { prefs.preferredVoice("ivy") })
    icon("Voice call")
    await(hasTestTag("realtime.start") and hasText("Start sample"))
    unchanged()
    icon("Close GPT-Live")
    await(hasTestTag("calls.page"))
    icon("Close voice call")
    restored()
    botModel("grok-live")
    calls()
    await(hasText("Grok Live is selected.", substring = true))
    icon("Close voice call")
    restored()
    botModel("default")
    assertNull(read { prefs.voiceChoice("default") })
    assertEquals(VoiceEngine.Standard, read { prefs.preferredVoice("default") })
    calls()
    await(hasText("Start demo call"))
    icon("Close voice call")
    restored()
}

internal fun VoiceQaWorkflows.botVoices() {
    tag("tab-more")
    icon("Settings")
    val row = hasTestTag("settings.row.voice") and hasText("Voice & calls")
    await(hasTestTag("settings.directory")).performScrollToNode(row)
    click(row)
    reader("Otto")
    chooseVoice("Reed", 1.25)
    verifyVoice("default", "Reed", 1.25)
    tag("tab-bots")
    restored()

    icon("Back")
    tap("Ivy")
    val ivy = prepare("Ivy", "ivy", "finish", "Ivy's paint notes")
    assertEquals(original.owner.account, ivy.owner.account)
    search("Read aloud", "TTS")
    reader("Ivy")
    await(hasText("Android voice") and hasText("Automatic", substring = true))
    chooseVoice("Sol", 0.75)
    verifyVoice("ivy", "Sol", 0.75)
    verifyVoice("default", "Reed", 1.25)
    tag("tab-bots")
    await(hasTestTag("chat.title") and hasText("Ivy"))
    await(hasTestTag("composer") and hasText(ivy.draft.text))
    assertEquals(ivy.owner, read { phones.owner() })
    assertEquals(ivy.draft, read { draft() })
    icon("Back")
    tap("Otto")
    restored()
    assertEquals(ivy.draft, read { drafts[ivy.key] })
    demo()
    tag("speech.latest")
    await(hasText("Silent demo"))
    await(hasText("Reed · Headphones · 1.25×", substring = true))
    tag("speech.stop")
    restored()
}

internal fun VoiceQaWorkflows.interruptedReader() {
    search("Read aloud", "TTS")
    reader("Otto")
    tap("Try a long reply")
    await(hasText("Silent demo"))
    tap("Simulate interruption")
    await(hasText("Reading paused"))
    await(hasText("Another app needs audio. Resume when you’re ready."))
    tag("speech.output")
    await(hasText("Choose a fictional output. This demo stays silent."))
    inDialog("Device speaker")
    await(hasText("Reading paused"))
    await(hasAnyAncestor(hasTestTag("speech.controls")) and hasText("Device speaker", substring = true))
    click(hasTestTag("speech.pause") and hasContentDescription("Resume reading"))
    await(hasText("Silent demo"))
    tap("Simulate missing voices")
    await(hasText("No offline Android voice is available for this language. Install voice data or choose another language."))
    unchanged()
    tap("Restore demo voices")
    await(hasText("4 fictional voices available."))
    demo()
    tap("Preview voice")
    await(hasText("Silent preview"))
    ui.onAllNodesWithTag("speech.controls").assertCountEquals(1)
    click(hasTestTag("speech.stop") and hasContentDescription("Stop preview"))
    await(hasText("Preview voice") and isEnabled())
    tag("tab-bots")
    restored()
}
