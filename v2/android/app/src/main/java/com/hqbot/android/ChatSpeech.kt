package com.hqbot.android

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalWindowInfo
import com.hqbot.android.speech.SpeechReader
import com.hqbot.android.speech.rememberSpeechReader
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

internal const val BOT_SPEECH = "botSpeech"

internal val Bubble.readableAloud: Boolean get() =
    role == "assistant" && text.isNotBlank() && !failed && !decisionOnly && !partial && !commentary &&
        !protectedTurn && !missingResult && toolOutput == null && workOffers.isEmpty() && comparisons.isEmpty()

internal fun HqModel.voiceGateway(): HqApi? = api?.takeIf {
    online && !readOnly && !switching && engine != Engine.OPENCLAW && it.profile == bot?.key &&
        selected?.supportsVoice(bot) == true && currentGateway(it)
}

@Composable internal fun rememberReader(m: HqModel): SpeechReader {
    val account = m.account?.key
    val profile = m.bot?.key.orEmpty()
    val chat = m.selected?.key
    fun attached() = m.account?.key == account && m.bot?.key == profile && !m.switching
    return key(account, profile, chat) {
        rememberSpeechReader(
            api = m.voiceGateway(), demo = m.engine == Engine.DEMO,
            value = m.prefs.child(BOT_SPEECH).optString(profile), rate = m.prefs.optDouble("rate", 1.0).toFloat(),
            onPreference = { value -> if (attached()) m.setScoped(BOT_SPEECH, profile, value) },
            onIssue = { if (attached()) m.notice = it }
        )
    }
}

/** Give the chat window focus after closing the action menu, and recheck the exact
 * final reply before allowing either the local reader or opted-in gateway to speak. */
@Composable internal fun rememberReadAction(
    m: HqModel, reader: SpeechReader, rows: List<Bubble>, busy: Boolean
): (Bubble) -> Unit {
    val window = LocalWindowInfo.current
    val visible by rememberUpdatedState(rows)
    var requested by remember(reader) { mutableStateOf<Bubble?>(null) }
    LaunchedEffect(requested, reader, busy) {
        if (busy) {
            reader.stop()
            requested = null
            return@LaunchedEffect
        }
        val row = requested ?: return@LaunchedEffect
        val ready = withTimeoutOrNull(1000) { snapshotFlow { window.isWindowFocused }.first { it } }
        if (ready == true && m.inForeground && !m.switching && m.nav.page == "conversation" &&
            visible.any { it.key == row.key && it.text == row.text && it.readableAloud }) {
            reader.toggle(row.text, row.key)
        }
        requested = null
    }
    return { row ->
        if (reader.isReading(row.text, row.key)) reader.stop()
        else if (!busy && row.readableAloud) requested = row
    }
}
