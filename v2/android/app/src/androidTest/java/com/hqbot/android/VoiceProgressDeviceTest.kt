package com.hqbot.android

import android.app.Notification
import android.app.NotificationManager
import android.os.Build
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.hqbot.android.calls.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Uses synthetic state transitions only. No recorder, API client, recognizer or speaker is created.
 * Run once with microphone permission denied and once with it granted on a disposable emulator. */
@RunWith(AndroidJUnit4::class)
class VoiceProgressDeviceTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Test fun notificationPermissionMuteAndEndAreBoundToTheVisibleCall() {
        val harness = InstrumentationRegistry.getInstrumentation()
        val app = harness.targetContext.applicationContext
        val manager = app.getSystemService(NotificationManager::class.java)
        fun notification() = manager.activeNotifications.singleOrNull { it.id == VOICE_NOTICE }?.notification
        fun waitFor(label: String, ready: () -> Boolean) {
            val until = SystemClock.uptimeMillis() + 8_000
            while (!ready() && SystemClock.uptimeMillis() < until) SystemClock.sleep(80)
            assertTrue(label, ready())
        }
        val name = "Fictional Orchid"
        val owner = CallOwner("studio", "maple", "room", false)
        val commands = java.util.concurrent.CopyOnWriteArrayList<VoiceAction>()
        var turn = CallTurn().start(CallOptions(), 1).copy(lastAudio = name)
        val grant = VoiceGrant(owner, Any(), java.util.UUID.randomUUID().toString(), SystemClock.elapsedRealtime(),
            turn = { turn }, valid = { true }, refresh = {}, act = {
                commands += it
                turn = when (it) {
                    VoiceAction.MUTE -> turn.toggleMic(2)
                    VoiceAction.HOLD -> turn.hold()
                    VoiceAction.END -> turn.end()
                }
                if (it != VoiceAction.MUTE) OngoingVoice.active?.let { session -> OngoingVoice.release(session) }
            })
        try {
            val allowed = app.micUsable() && app.voiceAlertsAllowed()
            if (InstrumentationRegistry.getArguments().containsKey("cycleTestDisplay")) {
                assertTrue("The lock-screen pass requires both permissions", allowed)
            }
            InstrumentationRegistry.getArguments().getString("requireVoiceNotice")?.let { requirement ->
                assertEquals("Unexpected call or notification permission", requirement.toBooleanStrict(), allowed)
            }
            val started = ui.runOnIdle { app.startVoiceProgress(grant) }
            assertEquals(allowed, started)
            if (!allowed) {
                assertNull(notification())
                assertNull(ui.runOnIdle { OngoingVoice.active })
                assertTrue(commands.isEmpty())
                return
            }
            waitFor("Visible microphone service") { notification()?.actions?.size == 2 }
            val card = checkNotNull(notification())
            assertEquals(listOf("Mute", "End"), card.actions.map { it.title.toString() })
            assertEquals(app.canPromoteVoice(), card.extras.getBoolean(VOICE_PROMOTION))
            if (Build.VERSION.SDK_INT >= 36 && app.canPromoteVoice()) {
                assertTrue("Call can be shown as a Live Update", card.hasPromotableCharacteristics())
            }
            val visible = listOf(Notification.EXTRA_TITLE, Notification.EXTRA_TEXT).joinToString(" ") {
                card.extras.getCharSequence(it).toString()
            }
            for (needle in listOf(name, owner.account, owner.profile, owner.session)) assertFalse(visible.contains(needle))
            val mute = card.actions.first().actionIntent
            val end = card.actions.last().actionIntent
            ui.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
            withFixtureDisplayOff {
                assertEquals(Notification.VISIBILITY_PUBLIC, checkNotNull(notification()).visibility)
                mute.send()
                waitFor("Mute removes the action") {
                    notification()?.actions?.singleOrNull()?.title == "End" && commands == listOf(VoiceAction.MUTE)
                }
                mute.send()
                end.send()
                waitFor("Ended service releases its notification") { notification() == null }
            }
            assertEquals(listOf(VoiceAction.MUTE, VoiceAction.END), commands.toList())
            harness.runOnMainSync { assertNull(OngoingVoice.active) }
            ui.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
            ui.runOnIdle { assertEquals(CallStage.Ended, turn.stage) }
        } finally {
            harness.runOnMainSync { OngoingVoice.release(grant, hold = true) }
        }
    }
}
