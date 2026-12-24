package com.hqbot.android.personal

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat

private fun Context.canCountSteps(): Boolean = Build.VERSION.SDK_INT < 29 ||
    ContextCompat.checkSelfPermission(this, Manifest.permission.ACTIVITY_RECOGNITION) ==
        PackageManager.PERMISSION_GRANTED

private fun SensorManager.stepSensor(): Sensor? =
    getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) ?: getDefaultSensor(Sensor.TYPE_STEP_COUNTER)

/** Checks only on a tap. A permission result can unlock Start, never start a listener. */
@Composable
internal fun rememberStepCheck(visit: PersonalVisit, result: (StepIssue?) -> Unit): () -> Unit {
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (visit.valid()) result(if (granted) null else StepIssue.DENIED)
    }
    return {
        try {
            when {
                !visit.ready() -> result(StepIssue.INTERRUPTED)
                context.getSystemService(SensorManager::class.java)?.stepSensor() == null ->
                    result(StepIssue.MISSING)
                context.canCountSteps() -> result(null)
                else -> permission.launch(Manifest.permission.ACTIVITY_RECOGNITION)
            }
        } catch (_: SecurityException) {
            result(StepIssue.DENIED)
        } catch (_: RuntimeException) {
            result(StepIssue.UNAVAILABLE)
        }
    }
}

internal fun startAndroidSteps(
    context: Context,
    visit: PersonalVisit,
    failed: (StepIssue) -> Unit,
): StepRun? {
    var run: AndroidSteps? = null
    val issue = try {
        if (!visit.ready()) {
            StepIssue.INTERRUPTED
        } else if (!context.canCountSteps()) {
            StepIssue.DENIED
        } else {
            val manager = context.getSystemService(SensorManager::class.java)
            val sensor = manager?.stepSensor()
            if (manager == null || sensor == null) {
                StepIssue.MISSING
            } else {
                run = AndroidSteps(context, manager, sensor, visit, failed)
                if (run.listen()) return run
                StepIssue.UNAVAILABLE
            }
        }
    } catch (_: SecurityException) {
        StepIssue.DENIED
    } catch (_: RuntimeException) {
        StepIssue.UNAVAILABLE
    }
    run?.discard()
    failed(issue)
    return null
}

/**
 * One instance per Start. All calls run on the main thread, including sensor callbacks.
 * A late callback from an old registration cannot contribute to a new session.
 */
private class AndroidSteps(
    private val context: Context,
    private val manager: SensorManager,
    private val sensor: Sensor,
    private val visit: PersonalVisit,
    private val failed: (StepIssue) -> Unit,
) : BroadcastReceiver(), SensorEventListener, StepRun {
    private val session = MovementSession(
        if (sensor.type == Sensor.TYPE_STEP_DETECTOR) StepSource.DETECTOR else StepSource.COUNTER,
        SystemClock.elapsedRealtimeNanos(),
    )
    private var closed = false
    private var watchingScreen = false
    override val waitingForBaseline: Boolean get() = session.waitingForBaseline

    fun listen(): Boolean {
        ContextCompat.registerReceiver(
            context, this, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED
        )
        watchingScreen = true
        return visit.ready() && context.canCountSteps() &&
            manager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_NORMAL)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_SCREEN_OFF) interrupt(StepIssue.INTERRUPTED)
    }

    private fun interrupt(issue: StepIssue) {
        if (closed) return
        discard()
        failed(issue)
    }

    private fun allowed(): Boolean {
        if (closed) return false
        if (!visit.ready()) {
            interrupt(StepIssue.INTERRUPTED)
            return false
        }
        val permitted = try {
            context.canCountSteps()
        } catch (_: RuntimeException) {
            false
        }
        if (!permitted) interrupt(StepIssue.DENIED)
        return permitted
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (!allowed() || event.sensor != sensor) return
        val value = event.values.firstOrNull() ?: return
        session.sample(event.timestamp, value, SystemClock.elapsedRealtimeNanos())
        if (!session.active) interrupt(StepIssue.RESET)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    override fun reading(): MovementSummary? =
        if (allowed()) session.reading(SystemClock.elapsedRealtimeNanos()) else null

    override fun finish(): MovementSummary? {
        if (!allowed()) return null
        val summary = session.finish(SystemClock.elapsedRealtimeNanos())
        discard()
        return summary
    }

    override fun discard() {
        if (closed) return
        closed = true
        session.discard()
        // Android may have already detached a registration during activity teardown.
        // Invalidate the run before releasing either callback and always release both.
        try {
            manager.unregisterListener(this)
        } catch (_: SecurityException) {
            // Access was revoked. Any queued samples are rejected by allowed().
        } finally {
            if (watchingScreen) {
                watchingScreen = false
                try {
                    context.unregisterReceiver(this)
                } catch (_: IllegalArgumentException) {
                    // The activity already released this receiver.
                }
            }
        }
    }
}
