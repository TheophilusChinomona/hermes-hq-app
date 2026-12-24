package com.hqbot.android.device

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.EventNote
import com.hqbot.android.agenda.AgendaPicker
import androidx.compose.material.icons.outlined.ContactPage
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.MailOutline
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.DirectionsWalk
import androidx.compose.material.icons.outlined.MusicNote
import com.hqbot.android.personal.PersonalTool
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/**
 * Remember one instance per local account and provide it above both entry points.
 * Load and store only DeviceFeature.key values. The save callback should throw on failure.
 * Demo switches use their own in-memory set and never invoke save.
 */
class DevicePreferences(
    initial: Set<DeviceFeature> = emptySet(),
    private val save: (Set<DeviceFeature>) -> Unit = {},
) {
    private var choices by mutableStateOf(DeviceChoices(initial))

    fun isEnabled(feature: DeviceFeature, demo: Boolean): Boolean =
        choices.enabled(feature, demo)

    internal fun change(feature: DeviceFeature, allow: Boolean, demo: Boolean): Boolean {
        return try {
            choices = choices.changing(feature, allow, demo, save)
            true
        } catch (_: Exception) {
            false
        }
    }
}

val LocalDevicePreferences = staticCompositionLocalOf<DevicePreferences?> { null }

internal val DeviceFeature.title: String
    get() = when (this) {
        DeviceFeature.CONTACTS -> "Contact details"
        DeviceFeature.CALENDAR -> "Calendar and reminders"
        DeviceFeature.AGENDA -> "Calendar events"
        DeviceFeature.LOCATION -> "Approximate location"
        DeviceFeature.MESSAGES -> "Email and text drafts"
        DeviceFeature.CLOCK -> "Alarms and timers"
        DeviceFeature.MOVEMENT -> "Movement"
        DeviceFeature.MUSIC -> "Music"
    }

private val DeviceFeature.icon: ImageVector
    get() = when (this) {
        DeviceFeature.CONTACTS -> Icons.Outlined.ContactPage
        DeviceFeature.CALENDAR -> Icons.Outlined.CalendarMonth
        DeviceFeature.AGENDA -> Icons.Outlined.EventNote
        DeviceFeature.LOCATION -> Icons.Outlined.LocationOn
        DeviceFeature.MESSAGES -> Icons.Outlined.MailOutline
        DeviceFeature.CLOCK -> Icons.Outlined.Alarm
        DeviceFeature.MOVEMENT -> Icons.Outlined.DirectionsWalk
        DeviceFeature.MUSIC -> Icons.Outlined.MusicNote
    }

private val DeviceFeature.summary: String
    get() = when (this) {
        DeviceFeature.CONTACTS -> "Choose one phone number or email address."
        DeviceFeature.CALENDAR -> "Plan an event or a timed reminder."
        DeviceFeature.AGENDA -> "Review one event from a day you choose."
        DeviceFeature.LOCATION -> "Preview one rounded location while HQ is open."
        DeviceFeature.MESSAGES -> "Write a message to review in another app."
        DeviceFeature.CLOCK -> "Prepare an alarm or timer and review it in Clock."
        DeviceFeature.MOVEMENT -> "Count steps during a session you start and stop."
        DeviceFeature.MUSIC -> "Choose a music app or review a song search."
    }

private val DeviceFeature.consent: String
    get() = when (this) {
        DeviceFeature.CONTACTS -> "Pick a single detail in Contacts. HQ reads only your selection and can include the name if you choose."
        DeviceFeature.CALENDAR -> "Enter details and choose whether to open a calendar or reminder app. Creating an event here doesn’t require calendar access."
        DeviceFeature.AGENDA -> "After you allow calendar access, you can preview up to ten events for a day. Choose one and review the details to include in your draft. HQ can’t change events."
        DeviceFeature.LOCATION -> "Ask Android for approximate access to take one snapshot. HQ rounds the coordinates and stops when you leave."
        DeviceFeature.CLOCK -> "Review the time and any repeat days before opening Clock. Check the result there."
        DeviceFeature.MOVEMENT -> "Android can share steps while this session is visible. You choose whether to include the total in a draft."
        DeviceFeature.MUSIC -> "Open the app chooser. You can also review a search before sharing it with a music app."
        DeviceFeature.MESSAGES -> "Prepare one email or text. You review the recipient and message before opening another app, then decide whether to send it there."
    }

/** An inline group. The Device Access screen owns scrolling and the Android permissions link. */
@Composable
fun DeviceAccess(demo: Boolean) {
    val journal = LocalDeviceJournal.current
    val provided = LocalDevicePreferences.current
    val preferences = provided ?: if (demo) remember { DevicePreferences() } else null
    var failed by remember(preferences, demo) { mutableStateOf<DeviceFeature?>(null) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            "Personal tools",
            modifier = Modifier.semantics { heading() },
            style = MaterialTheme.typography.titleMedium,
        )
        DeviceHint(
            when {
                demo -> "Demo choices stay in memory. No device data or outside apps are used."
                preferences == null -> "Open Personal tools from chat to allow a tool for one visit."
                else -> "Turn on a tool to skip its first question for this account on this device. When off, you can allow it once in chat."
            }
        )
        DeviceGroup {
            DeviceFeature.entries.forEachIndexed { index, feature ->
                if (index > 0) DeviceDivider()
                if (preferences == null) {
                    DeviceLabel(feature.title, feature.summary, Modifier.padding(16.dp))
                } else {
                    DeviceToggle(feature.title, feature.summary, preferences.isEnabled(feature, demo)) { enabled ->
                        failed = if (preferences.change(feature, enabled, demo)) {
                            journal?.record(feature, if (enabled) DeviceAction.ENABLED else DeviceAction.DISABLED)
                            null
                        } else feature
                    }
                    if (failed == feature) {
                        DeviceProblem("Couldn’t save this choice. Try the switch again.")
                    }
                }
            }
        }
        DeviceHint("Only you can start a tool. Every draft and app action still needs your review.")
    }
}

/**
 * Host this as the chat sheet's content, keyed to the originating conversation.
 * onDraft is an exclusive handoff of reviewed text. The host owns dismissal, the final
 * destination check and any Insert prompt for an existing draft. onClose means cancel.
 */
@Composable
fun DeviceTools(demo: Boolean, onDraft: (String) -> Unit, onClose: () -> Unit, current: () -> Boolean = { true }) {
    val preferences = LocalDevicePreferences.current
    val journal = LocalDeviceJournal.current
    key(demo, preferences) {
        var active by remember { mutableStateOf<DeviceFeature?>(null) }
        var previous by remember { mutableStateOf<DeviceFeature?>(null) }
        val feature = active
        PersonalPrivacy(demo) {
            active?.let { journal?.record(it, DeviceAction.LOCKED) }
            active = null
            onClose()
        }
        if (feature == null) {
            DeviceFrame("Personal tools", demo, "Back to chat", onClose, focusBack = previous == null) {
                DeviceHint("Preview a detail or prepare a message. You choose what goes into this chat or opens in another app.")
                DeviceGroup {
                    DeviceFeature.entries.forEachIndexed { index, choice ->
                        if (index > 0) DeviceDivider()
                        DeviceRow(choice.title, choice.summary, choice.icon, focusOnReturn = previous == choice) {
                            active = choice
                            previous = choice
                        }
                    }
                }
            }
        } else {
            val allowed = preferences?.isEnabled(feature, demo) == true
            // A setting being revoked, a change of account or leaving the tool destroys
            // all transient grants, outstanding reads, form fields and previews.
            key(feature, allowed) {
                var once by remember { mutableStateOf(false) }
                val back: () -> Unit = { active = null }
                val draft: (String) -> Unit = { reviewed ->
                    if (current() && active == feature && (once || preferences?.isEnabled(feature, demo) == true)) {
                        journal?.record(feature, DeviceAction.REVIEWED)
                        active = null
                        onDraft(reviewed)
                    }
                }
                if (!allowed && !once) {
                    DeviceFrame(feature.title, demo, "Back to personal tools", back) {
                        DeviceHint(feature.consent)
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        DeviceHint("Allow this tool until you return to Personal tools. You can change this choice in Device Access.")
                        DeviceButton("Allow once", primary = true) {
                            journal?.record(feature, DeviceAction.ONCE)
                            once = true
                        }
                        DeviceButton("Cancel") {
                            journal?.record(feature, DeviceAction.DECLINED)
                            back()
                        }
                    }
                } else {
                    when (feature) {
                        DeviceFeature.CONTACTS -> ContactTool(demo, back, draft)
                        DeviceFeature.CALENDAR -> ScheduleTool(demo, back, draft)
                        DeviceFeature.LOCATION -> LocationTool(demo, back, draft)
                        DeviceFeature.MESSAGES -> MessageTool(demo, back, draft)
                        DeviceFeature.CLOCK, DeviceFeature.MOVEMENT, DeviceFeature.MUSIC, DeviceFeature.AGENDA -> {
                            val available = {
                                current() && active == feature && (once || preferences?.isEnabled(feature, demo) == true)
                            }
                            val report: (String) -> Unit = { label ->
                                val result = when (label) {
                                    "Preview opened" -> DeviceAction.PREVIEWED
                                    "Handoff requested" -> DeviceAction.HANDOFF
                                    "Session stopped" -> DeviceAction.STOPPED
                                    "Denied" -> DeviceAction.DENIED
                                    "Unavailable" -> DeviceAction.UNAVAILABLE
                                    "Canceled" -> DeviceAction.CANCELED
                                    else -> null // The same reviewed-draft handoff records Insert.
                                }
                                if (result != null && available()) journal?.record(feature, result)
                            }
                            val insert: (String) -> Boolean = { words ->
                                if (!available() || words.isBlank()) false else { draft(words); true }
                            }
                            if (feature == DeviceFeature.AGENDA) {
                                AgendaPicker(demo, available, insert, report, back)
                            } else {
                                PersonalTool(feature.key, demo, available, onEvent = report, onDraft = insert, onClose = back)
                            }
                        }
                    }
                }
            }
        }
    }
}
