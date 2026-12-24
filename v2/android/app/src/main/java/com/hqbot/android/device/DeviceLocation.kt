package com.hqbot.android.device

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.time.Instant
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

private const val COARSE = Manifest.permission.ACCESS_COARSE_LOCATION
private const val REFUSED = "Location access is off. Try again or allow approximate location in Device Access under Manage permissions."
private const val LOCATION_OFF = "Location is off. Turn it on in Android settings and try again."
private const val UNAVAILABLE = "No approximate location provider is available. Check Android’s location services and try again."
private const val NO_FIX = "No recent location was available. Keep HQ open and try again."
private const val STOPPED = "Location check stopped when you left HQ. Try again when you’re ready."
private const val MISSING_PERMISSION = "This version of HQ can’t request location. Update the app or choose another tool."

@Composable
internal fun LocationTool(demo: Boolean, onBack: () -> Unit, onDraft: (String) -> Unit) {
    var snapshot by remember { mutableStateOf<AreaSnapshot?>(null) }
    val preview = snapshot
    when {
        preview != null -> DeviceReview(preview, demo, onEdit = { snapshot = null }, onDraft = onDraft)
        demo -> DemoLocation(onBack) { snapshot = it }
        else -> AndroidLocation(onBack) { snapshot = it }
    }
}

@Composable
private fun LocationPanel(
    demo: Boolean,
    ready: Boolean,
    problem: String?,
    onBack: () -> Unit,
    onRequest: () -> Unit,
) {
    DeviceFrame("Approximate location", demo, "Back to personal tools", onBack) {
        DeviceHint("Take one snapshot while HQ is open. You’ll see coordinates rounded to one decimal place and the time in UTC.")
        DeviceHint("The position may be several kilometres off. There’s no background tracking or address lookup.")
        if (problem != null) DeviceProblem(problem)
        if (ready) {
            DeviceHint("Access is ready. Confirm when you want a snapshot.",
                Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        }
        val label = when {
            problem != null -> "Try again"
            ready -> "Take snapshot"
            else -> "Check approximate location access"
        }
        DeviceButton(label, primary = true, onClick = onRequest)
        DeviceButton("Cancel", onClick = onBack)
    }
}

@Composable
private fun DemoLocation(onBack: () -> Unit, onSelected: (AreaSnapshot) -> Unit) {
    val journal = LocalDeviceJournal.current
    var asking by remember { mutableStateOf(false) }
    var ready by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    if (asking) {
        DeviceFrame("Location access", true, "Cancel location request", { asking = false }) {
            DeviceHint("Try the permission choices with a fictional location. Android permissions won’t change.")
            DeviceButton("Allow one snapshot", primary = true) {
                ready = true
                asking = false
            }
            DeviceButton("Deny access") {
                journal?.record(DeviceFeature.LOCATION, DeviceAction.DENIED)
                problem = "Access denied in this demo. Try again to allow one snapshot."
                asking = false
            }
            DeviceButton("Simulate location off") {
                problem = "Location is off in this demo. Try again to choose another outcome."
                asking = false
            }
        }
    } else {
        LocationPanel(true, ready, problem, onBack) {
            problem = null
            if (ready) onSelected(DeviceSamples.area()) else asking = true
        }
    }
}

@Composable
private fun AndroidLocation(onBack: () -> Unit, onSelected: (AreaSnapshot) -> Unit) {
    val journal = LocalDeviceJournal.current
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf(false) }
    var ready by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var job by remember { mutableStateOf<Job?>(null) }

    // Only a user tap below may start a location operation, even after the permission result.
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (asking) {
            asking = false
            if (!granted) journal?.record(DeviceFeature.LOCATION, DeviceAction.DENIED)
            ready = granted
            problem = if (granted) null else REFUSED
        }
    }
    LifecycleResumeEffect(Unit) {
        onPauseOrDispose {
            if (job != null) {
                job?.cancel()
                job = null
                ready = false
                problem = STOPPED
            }
        }
    }

    if (asking || job != null) {
        DeviceFrame("Approximate location", false, "Cancel location request", onBack) {
            DeviceHint(if (asking) "Waiting for Android’s permission…" else "Looking for one approximate location…",
                Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            DeviceButton("Cancel") {
                job?.cancel()
                onBack()
            }
        }
    } else {
        LocationPanel(false, ready, problem, onBack) {
            if (lifecycle.currentState != Lifecycle.State.RESUMED || job != null || asking) return@LocationPanel
            problem = null
            try {
                if (ContextCompat.checkSelfPermission(context, COARSE) != PackageManager.PERMISSION_GRANTED) {
                    ready = false
                    if (declaresApproximateLocation(context)) {
                        asking = true
                        permission.launch(COARSE)
                    } else {
                        problem = MISSING_PERMISSION
                    }
                } else if (!ready) {
                    ready = true
                } else {
                    // Start lazily so even an immediate "provider off" completion clears the right job.
                    val work = scope.launch(start = kotlinx.coroutines.CoroutineStart.LAZY) {
                        val result = try {
                            locate(context)
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: SecurityException) {
                            Fix.Failed(REFUSED)
                        } catch (_: RuntimeException) {
                            Fix.Failed(UNAVAILABLE)
                        }
                        job = null
                        ready = false
                        if (lifecycle.currentState != Lifecycle.State.RESUMED) {
                            problem = STOPPED
                        } else when (result) {
                            is Fix.Failed -> problem = result.reason
                            is Fix.Found -> onSelected(result.snapshot)
                        }
                    }
                    job = work
                    work.start()
                }
            } catch (_: RuntimeException) {
                asking = false
                ready = false
                problem = "Android couldn’t request location access. Check permissions and try again."
            }
        }
    }
}

// The host can ship without the optional manifest permission. Inspect only HQ's own
// declaration, on the same explicit tap, so settings aren't suggested for a missing feature.
@Suppress("DEPRECATION")
private fun declaresApproximateLocation(context: Context): Boolean = try {
    context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
        .requestedPermissions?.contains(COARSE) == true
} catch (_: PackageManager.NameNotFoundException) {
    false
}

private sealed interface Fix {
    class Found(val snapshot: AreaSnapshot) : Fix
    class Failed(val reason: String) : Fix
}

private suspend fun locate(context: Context): Fix {
    val manager = context.getSystemService(LocationManager::class.java) ?: return Fix.Failed(UNAVAILABLE)
    if (!LocationManagerCompat.isLocationEnabled(manager)) return Fix.Failed(LOCATION_OFF)
    val provider = when {
        Build.VERSION.SDK_INT >= 31 && manager.isProviderEnabled(LocationManager.FUSED_PROVIDER) ->
            LocationManager.FUSED_PROVIDER
        manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
        else -> return Fix.Failed(UNAVAILABLE)
    }
    val snapshot = withTimeoutOrNull(15_000L) {
        suspendCancellableCoroutine<AreaSnapshot?> { continuation ->
            if (ContextCompat.checkSelfPermission(context, COARSE) != PackageManager.PERMISSION_GRANTED) {
                throw SecurityException()
            }
            val signal = CancellationSignal()
            continuation.invokeOnCancellation { signal.cancel() }
            LocationManagerCompat.getCurrentLocation(
                manager, provider, signal, ContextCompat.getMainExecutor(context)
            ) { location ->
                if (continuation.isActive) continuation.resume(location?.roundedSnapshot())
            }
        }
    }
    return if (snapshot == null) Fix.Failed(NO_FIX) else Fix.Found(snapshot)
}

private fun Location.roundedSnapshot(): AreaSnapshot? {
    val now = SystemClock.elapsedRealtimeNanos()
    val fixed = elapsedRealtimeNanos
    if (fixed <= 0 || fixed > now || !hasAccuracy() || !accuracy.isFinite() || accuracy < 0) return null
    val ageMillis = (now - fixed) / 1_000_000L
    // Use the monotonic fix age instead of passing through an arbitrary provider timestamp.
    return AreaSnapshot.fromFix(latitude, longitude, ageMillis, Instant.now().minusMillis(ageMillis))
}
