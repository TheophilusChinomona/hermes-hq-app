package com.hqbot.android.device

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.CalendarContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.time.Instant

private val AppDraft.destination: String
    get() = when (this) {
        is EventDraft -> "Calendar"
        is ReminderDraft -> "reminder app"
        is MessageDraft -> if (kind == MessageKind.SMS) "Messages" else "email app"
    }

private val DeviceDraft.reviewTitle: String
    get() = when (this) {
        is ContactDetail -> "Review contact detail"
        is AreaSnapshot -> "Review location"
        is EventDraft -> "Review event"
        is ReminderDraft -> "Review reminder"
        is MessageDraft -> "Review message"
    }

private val DeviceDraft.editLabel: String
    get() = when (this) {
        is ContactDetail -> "Choose another detail"
        is AreaSnapshot -> "Discard snapshot"
        is ScheduleDraft, is MessageDraft -> "Edit details"
    }

@Composable
internal fun DeviceReview(
    draft: DeviceDraft,
    demo: Boolean,
    onEdit: () -> Unit,
    onDraft: (String) -> Unit,
) {
    // Every alternate destination gets a fresh, exact preview before it can be opened.
    var stack by remember(draft) { mutableStateOf(listOf(draft)) }
    val current = stack.last()
    val back: () -> Unit = { if (stack.size > 1) stack = stack.dropLast(1) else onEdit() }
    val editLabel = if (stack.size > 1) "Back to previous preview" else current.editLabel

    val feature = when (current) {
        is AreaSnapshot -> DeviceFeature.LOCATION
        is ContactDetail -> DeviceFeature.CONTACTS
        is EventDraft, is ReminderDraft -> DeviceFeature.CALENDAR
        is MessageDraft -> DeviceFeature.MESSAGES
    }
    val journal = LocalDeviceJournal.current
    androidx.compose.runtime.LaunchedEffect(current) { journal?.record(feature, DeviceAction.PREVIEWED) }
    key(current) {
        var demoEditor by remember { mutableStateOf(false) }
        var simulateMissing by remember { mutableStateOf(false) }
        val handoff = remember { mutableStateOf(false) }
        val opening by handoff
        if (demo && demoEditor && current is AppDraft) {
            val close: () -> Unit = { demoEditor = false }
            DeviceFrame("Demo editor", true, "Return to preview", close) {
                DeviceHint("This is the handoff to ${current.destination}. No app opened and nothing was saved or sent.")
                PreviewCard(current)
                DeviceButton("Return to preview", primary = true, onClick = close)
                DeviceButton("Simulate unavailable app") {
                    simulateMissing = true
                    demoEditor = false
                }
            }
        } else {
            DeviceFrame(current.reviewTitle, demo, editLabel, back) {
                PreviewCard(current)
                when (current) {
                    is AreaSnapshot -> DeviceHint("This text can reveal your area. Your location won’t update as you move.")
                    is ContactDetail -> Unit
                    is EventDraft -> DeviceHint(
                        when {
                            current !== draft -> "Set the alert at the start of this short event in Calendar before saving."
                            current.reminder == null -> "Check the time and any default alerts in Calendar before saving."
                            else -> "The reminder is a note in the event. Set the alert in Calendar before saving, or prepare a separate reminder here."
                        }
                    )
                    is ReminderDraft -> DeviceHint("Check the title and time. This reminder is separate from any calendar event.")
                    is MessageDraft -> DeviceHint("Check the recipient and message in your app. You choose whether to send it there.")
                }

                if (current is AppDraft) {
                    if (demo) {
                        if (simulateMissing) DeviceProblem("No app is available in this example. Try again to see the handoff.")
                        DeviceButton(if (simulateMissing) "Try again" else "Preview in demo editor", primary = true) {
                            simulateMissing = false
                            journal?.record(feature, DeviceAction.EDITOR)
                            demoEditor = true
                        }
                    } else {
                        AndroidEditor(current, handoff, feature)
                    }
                    if (opening) return@DeviceFrame
                    when (current) {
                        is EventDraft -> current.reminder?.let { reminder ->
                            DeviceButton("Preview separate reminder") {
                                if (!opening && stack.last() === current) stack = stack + reminder
                            }
                        }
                        is ReminderDraft -> DeviceButton("Preview as a 15-minute calendar event") {
                            if (!opening && stack.last() === current) stack = stack + current.calendarAlternative()
                        }
                        is MessageDraft -> Unit
                    }
                }
                DeviceHint("You can review and edit this text in chat before sending.")
                DeviceButton("Use in draft", primary = current !is AppDraft) {
                    if (!opening && stack.last() === current && !demoEditor) onDraft(current.text)
                }
                DeviceButton(editLabel, onClick = back)
            }
        }
    }
}

@Composable
private fun PreviewCard(draft: DeviceDraft) {
    DeviceGroup {
        Text(draft.text, modifier = Modifier.padding(16.dp), style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun AndroidEditor(draft: AppDraft, handoff: MutableState<Boolean>, feature: DeviceFeature) {
    val journal = LocalDeviceJournal.current
    if (draft is ReminderDraft && Build.VERSION.SDK_INT < 30) {
        DeviceHint("This Android version can use a calendar event instead. Set its alert in Calendar.")
        return
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var opening by handoff
    var returned by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val editor = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        // Editors can return RESULT_CANCELED even after a save. Never infer delivery.
        opening = false
        returned = true
    }
    if (opening) {
        DeviceHint("Waiting for ${draft.destination}…")
        return
    }
    if (returned) {
        val action = if (draft is MessageDraft) "sent" else "saved"
        DeviceHint("HQ can’t tell whether this was $action. Check the other app before trying again.",
            Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    }
    if (problem != null) DeviceProblem(problem.orEmpty())
    DeviceButton("Open ${draft.destination}", primary = true) {
        if (opening || lifecycle.currentState != Lifecycle.State.RESUMED) return@DeviceButton
        returned = false
        problem = null
        if (draft is ScheduleDraft && draft.expired(Instant.now())) {
            problem = "The event or reminder time has passed. Go back and choose a later time."
            return@DeviceButton
        }
        try {
            opening = true
            editor.launch(draft.editorIntent())
            journal?.record(feature, DeviceAction.EDITOR)
        } catch (_: ActivityNotFoundException) {
            journal?.record(feature, DeviceAction.UNAVAILABLE)
            opening = false
            problem = "No compatible app opened. Install or enable one and try again, or keep the text in chat."
        } catch (_: RuntimeException) {
            opening = false
            problem = "Android couldn’t open the editor. Check your default apps and try again."
        }
    }
}

/** Only called from the reviewed Open button. Never issue a provider write, alarm or send command. */
private fun AppDraft.editorIntent(): Intent = when (this) {
    is EventDraft -> Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI).apply {
        putExtra(CalendarContract.Events.TITLE, title)
        putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start.toInstant().toEpochMilli())
        putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end.toInstant().toEpochMilli())
        putExtra(CalendarContract.Events.EVENT_TIMEZONE, start.zone.id)
        if (place.isNotEmpty()) putExtra(CalendarContract.Events.EVENT_LOCATION, place)
        if (description.isNotEmpty()) putExtra(CalendarContract.Events.DESCRIPTION, description)
    }
    is ReminderDraft -> {
        if (Build.VERSION.SDK_INT < 30) throw ActivityNotFoundException()
        Intent(Intent.ACTION_CREATE_REMINDER).apply {
            putExtra(Intent.EXTRA_TITLE, title)
            putExtra(Intent.EXTRA_TIME, start.toInstant().toEpochMilli())
            if (description.isNotEmpty()) putExtra(Intent.EXTRA_TEXT, description)
        }
    }
    is MessageDraft -> when (kind) {
        MessageKind.EMAIL -> Intent(Intent.ACTION_SENDTO, Uri.fromParts("mailto", recipient, null)).apply {
            if (subject.isNotEmpty()) putExtra(Intent.EXTRA_SUBJECT, subject)
            putExtra(Intent.EXTRA_TEXT, body)
        }
        MessageKind.SMS -> Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", recipient, null))
            .putExtra("sms_body", body)
    }
}
