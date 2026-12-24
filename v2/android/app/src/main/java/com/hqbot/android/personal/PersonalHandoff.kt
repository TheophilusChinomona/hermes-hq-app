package com.hqbot.android.personal

import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.AlarmClock
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat

private const val SET_ALARM = "com.android.alarm.permission.SET_ALARM"

@Composable
internal fun AppReview(visit: PersonalVisit, request: AppRequest, onEdit: () -> Unit) {
    val reviewed = visit.preview(request.text)
    val music = request is MusicRequest
    val title = when (request) {
        is AlarmRequest -> "Review alarm"
        is TimerRequest -> "Review timer"
        is MusicRequest -> "Review music"
    }
    var state by remember(request) { mutableStateOf(Handoff.READY) }
    var demoApp by remember(request) { mutableStateOf("") }
    val flow = remember(request) { HandoffFlow(visit) { state = it } }
    if (visit.demo && state == Handoff.DEMO_CHOICE) {
        val cancel = { flow.simulate(null) }
        PersonalFrame(if (music) "Demo music apps" else "Demo Clock", true, "Cancel demo request", cancel) {
            Hint("Try an outcome here. No app will open and nothing will be scheduled or played.")
            ReviewCard(reviewed)
            val choose: (String) -> Unit = { name ->
                if (state == Handoff.DEMO_CHOICE && visit.ready()) {
                    demoApp = name
                    flow.simulate(Dispatch.REQUESTED)
                }
            }
            if (music) {
                PersonalButton("Choose Pebble Chimes", true) { choose("Pebble Chimes") }
                PersonalButton("Choose Echo Orchard") { choose("Echo Orchard") }
            } else {
                PersonalButton("Return from demo Clock", true) { choose("Demo Clock") }
            }
            PersonalButton("Simulate denial") { flow.simulate(Dispatch.DENIED) }
            PersonalButton("Simulate unavailable app") { flow.simulate(Dispatch.UNAVAILABLE) }
            PersonalButton("Cancel", onClick = cancel)
        }
        return
    }

    val launch = if (visit.demo) null else rememberHandoff(request, flow::returned)
    PersonalFrame(title, visit.demo, "Edit details", onEdit) {
        ReviewCard(reviewed)
        when (state) {
            Handoff.WAITING -> {
                Notice("Request sent to Android. HQ can’t confirm the result.")
                PersonalButton("Done", onClick = visit::close)
                return@PersonalFrame
            }
            Handoff.RETURNED -> {
                Notice(when {
                    visit.demo && music -> "You chose $demoApp in the demo. No app opened and nothing played."
                    visit.demo -> "You returned from demo Clock. Nothing was scheduled."
                    request is MusicRequest && request.query != null ->
                        "HQ can’t tell if you chose an app. If none appeared, edit the request and try without a search."
                    music -> "HQ can’t tell if you chose an app. If none appeared, check that a music app is enabled."
                    else -> "HQ can’t confirm what Clock set. Check Clock before trying again."
                })
                PersonalButton("Done", primary = true, onClick = visit::close)
            }
            else -> {
                Hint(when {
                    visit.demo -> "The demo keeps this request here. You can try another outcome or insert the example."
                    music -> "Android will ask you to choose an app. You can cancel there. HQ won’t request playback."
                    else -> "Opening Clock may set this immediately. Check the details in Clock and make any changes there."
                })
                when (state) {
                    Handoff.CANCELED -> Notice("Demo request canceled. You can edit or try again.")
                    Handoff.DENIED -> Notice(when {
                        visit.demo -> "Access denied in this example. Try another outcome."
                        music -> "Android blocked the music request. Check your app settings and try again."
                        else -> "Android blocked this request. HQ needs permission to set alarms and timers."
                    }, true)
                    Handoff.UNAVAILABLE -> Notice(when {
                        visit.demo -> "No app is available in this example. Try another outcome."
                        request is MusicRequest && request.query != null ->
                            "Couldn’t open a music search. Edit the request to try without a search."
                        music -> "Couldn’t open a music app. Check that a music app is enabled."
                        else -> "Couldn’t open Clock. Check that a compatible clock app is enabled."
                    }, true)
                    else -> Unit
                }
                val label = when {
                    visit.demo && music -> "Choose a demo music app"
                    visit.demo -> "Preview in demo Clock"
                    music -> "Choose a music app"
                    else -> "Open Clock"
                }
                PersonalButton(label, primary = true) { flow.request(launch) }
            }
        }
        InsertButton(visit, reviewed)
        PersonalButton("Edit details", onClick = onEdit)
    }
}

@Composable
private fun rememberHandoff(request: AppRequest, returned: () -> Unit): () -> Dispatch {
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        // Editors can return RESULT_CANCELED even after applying changes. Ignore data and codes.
        returned()
    }
    return {
        try {
            if (request !is MusicRequest &&
                ContextCompat.checkSelfPermission(context, SET_ALARM) != PackageManager.PERMISSION_GRANTED
            ) {
                Dispatch.DENIED
            } else {
                launcher.launch(request.systemUi())
                Dispatch.REQUESTED
            }
        } catch (_: ActivityNotFoundException) {
            Dispatch.UNAVAILABLE
        } catch (_: SecurityException) {
            Dispatch.DENIED
        } catch (_: RuntimeException) {
            Dispatch.UNAVAILABLE
        }
    }
}

/** Called only by the final reviewed button. No app discovery, fallback URLs or playback intents. */
private fun AppRequest.systemUi(): Intent = when (this) {
    is AlarmRequest -> Intent(AlarmClock.ACTION_SET_ALARM).apply {
        putExtra(AlarmClock.EXTRA_SKIP_UI, false)
        putExtra(AlarmClock.EXTRA_HOUR, time.hour)
        putExtra(AlarmClock.EXTRA_MINUTES, time.minute)
        if (calendarDays.isNotEmpty()) putIntegerArrayListExtra(AlarmClock.EXTRA_DAYS, ArrayList(calendarDays))
        if (label.isNotEmpty()) putExtra(AlarmClock.EXTRA_MESSAGE, label)
    }
    is TimerRequest -> Intent(AlarmClock.ACTION_SET_TIMER).apply {
        putExtra(AlarmClock.EXTRA_SKIP_UI, false)
        putExtra(AlarmClock.EXTRA_LENGTH, seconds)
        if (label.isNotEmpty()) putExtra(AlarmClock.EXTRA_MESSAGE, label)
    }
    is MusicRequest -> {
        val target = if (query == null) {
            Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_MUSIC)
        } else {
            Intent(MediaStore.INTENT_ACTION_MEDIA_SEARCH)
                .putExtra(SearchManager.QUERY, query)
                .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/audio")
        }
        Intent.createChooser(target, "Choose a music app")
    }
}
