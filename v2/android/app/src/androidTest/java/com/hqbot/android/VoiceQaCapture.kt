package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.*
import org.junit.Assert.*

private const val sampleWords = "Save two seats for the lantern workshop on Saturday."

private fun VoiceQaWorkflows.dictation() {
    demo()
    icon("Dictate")
    await(hasText("Demo · No microphone or network"))
    await(hasTestTag("dictation.source.Device") and isSelected())
}

private fun VoiceQaWorkflows.menu(name: String, choice: String) {
    tag("dictation.$name")
    click(hasAnyAncestor(isPopup()) and hasText(choice))
    await(hasTestTag("dictation.$name") and hasText(choice))
    ui.waitForIdle()
}

internal fun VoiceQaWorkflows.interruptedDictation() {
    dictation()
    val live = hasTestTag("dictation.liveWords")
    if (await(live).fetchSemanticsNode().config[SemanticsProperties.ToggleableState] == ToggleableState.Off) click(live)
    await(live and isOn())
    tag("dictation.start")
    await(hasTestTag("dictation.preview") and hasText("Save", substring = true))
    tag("dictation.interrupt")
    await(hasTestTag("dictation.notice") and hasText("Dictation stopped"))
    unchanged()
    tag("dictation.recover")
    val field = hasTestTag("dictation.words")
    await(field and hasText("Save", substring = true))
    replace(field, "Keep the sketch.")
    tag("dictation.more")
    menu("scenario", "Permission denied")
    await(hasTestTag("dictation.notice") and hasText("Microphone access is off"))
    click(hasTestTag("dictation.reset") and hasText("Restore demo access"))
    menu("scenario", "Offline")
    await(hasTestTag("dictation.notice") and hasText("Speech service is offline"))
    await(hasTestTag("dictation.source.Device") and isSelected())
    click(hasTestTag("dictation.start") and hasText("Start dictation"))
    tag("dictation.stop")
    val joined = "Keep the sketch. $sampleWords"
    await(field and hasText(joined))
    unchanged()
    tag("dictation.insert")
    restored(original.draft.copy(text = original.draft.text + " " + joined))
}

internal fun VoiceQaWorkflows.hermesTakeRecovery() {
    dictation()
    menu("scenario", "Hermes speech is off")
    await(hasTestTag("dictation.source.Hermes") and isSelected())
    menu("microphone", "USB microphone")
    fun take(input: String) {
        demo()
        click(hasTestTag("dictation.start") and hasText("Record for Hermes"))
        await(hasTestTag("dictation.status") and hasText("Recording"))
        await(hasText(input))
        await(hasText("Audio stays here until you choose Transcribe with Hermes."))
        tag("dictation.stop")
        await(hasTestTag("dictation.status") and hasText("Ready to transcribe"))
        await(hasTestTag("dictation.transcribe") and isEnabled())
        unchanged()
    }
    take("USB microphone")
    tag("dictation.discard")
    take("USB microphone")
    tag("dictation.transcribe")
    await(hasTestTag("dictation.notice") and hasText("Hermes couldn’t transcribe"))
    unchanged()
    menu("scenario", "Sample phrase")
    menu("microphone", "Built-in microphone")
    take("Built-in microphone")
    tag("dictation.transcribe")
    await(hasTestTag("dictation.words") and hasText(sampleWords))
    tag("dictation.close")
    restored()
}

internal fun VoiceQaWorkflows.cancelAndRetakeMemo() {
    demo()
    icon("Add to message")
    tap("Voice memo")
    await(hasTestTag("memo.demo") and hasText("Demo · Silent sample. The microphone and speaker stay off."))
    tag("memo.record")
    await(hasTestTag("memo.locked"))
    tag("memo.pause")
    await(hasTestTag("memo.paused"))
    tag("memo.cancel")
    await(hasTestTag("memo.status") and hasText("Ready to record"))
    unchanged()
    tag("memo.record")
    tag("memo.stop")
    await(hasTestTag("memo.waveform"))
    tag("memo.speed")
    await(hasContentDescription("Playback speed 1.5×"))
    unchanged()
    tag("memo.add")
    await(hasTestTag("memo.transcript"))
    await(hasContentDescription("Playback speed 1.5×"))
    tag("memo.chip.speed")
    await(hasContentDescription("Playback speed 2×"))
    val file = read { draft().files.single() }
    assertEquals("audio/wav", file.mime)
    assertEquals("voice-memo.wav", file.name)
    restored(original.draft.copy(files = listOf(file), recording = DraftMemo(file.id)))
    icon("Remove voice-memo.wav")
    restored()
}

internal fun VoiceQaWorkflows.reviewMemoAfterRestart() {
    // Seed the same zero-filled WAV as the gateway memo fixture. No recorder or player.
    val session = read {
        val recording = MemoSession(requireNotNull(account).key, requireNotNull(selected).key) {}
        beginMemo(recording)
        attachSources(listOf(AttachmentSource("voice-memo.wav", "audio/wav") {
            wire.silence().inputStream()
        }), recording = recording)
        recording
    }
    await(hasTestTag("memo.transcript"))
    val file = read {
        endMemo(session)
        draft().files.single()
    }
    val attached = original.draft.copy(files = listOf(file), recording = DraftMemo(file.id))
    val words = hasTestTag("memo.transcript.words")
    fun request(index: Int, answer: String) {
        restored(attached)
        tag("memo.transcript")
        val action = hasTestTag("memo.transcript.request") and isEnabled()
        await(action)
        assertEquals(attached, read { draft() })
        wire.permit(index)
        click(action)
        await(words and hasText(answer) and isEnabled())
        assertEquals(attached, read { draft() })
    }
    request(0, "First sample")
    replace(words, "Unaccepted review")
    restart()
    request(1, "Second sample")
    replace(words, "Brass samples")
    tag("memo.transcript.apply")
    await(hasText("Edit transcript"))
    val reviewed = attached.copy(recording = DraftMemo(file.id, "Brass samples"))
    restored(reviewed)
    restart()
    restored(reviewed)
}
