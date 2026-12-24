package com.hqbot.android.services

import android.app.Activity
import android.app.KeyguardManager
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import android.view.View
import android.widget.TextView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.hqbot.android.confirmSystemOwner
import kotlinx.coroutines.*
import org.json.JSONObject
import java.security.MessageDigest
import java.util.Base64

/** Compare the gateway's revision and masked hint without retaining either as display text. */
internal fun JSONObject.versionTag(): String {
    val fields = listOf("revision", "updated_at", "redacted_value").joinToString("\u0000") {
        when (val raw = opt(it)) {
            is String, is Number -> raw.toString()
            else -> ""
        }
    }
    return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(fields.toByteArray()))
}

/** Device approval cannot be restored, passed to a different Bot or reused after a failed request. */
internal class EnvironmentUnlock private constructor(
    private val gateway: ServiceGateway, private val field: EnvironmentKey, private val at: Long,
) {
    private var used = false
    fun consume(owner: ServiceGateway): EnvironmentKey {
        val allowed = !used && gateway === owner && SystemClock.elapsedRealtime() - at in 0L..5000L
        used = true
        insist(allowed, "Verify your device again.")
        return field
    }

    companion object {
        @Suppress("DEPRECATION")
        @Composable
        fun rememberAction(ui: ServiceUi, field: EnvironmentKey?, ready: Boolean,
                           show: (PrivateSetting) -> Unit): () -> Unit {
            val context = LocalContext.current
            val lock = remember(context) { context.getSystemService(KeyguardManager::class.java) }
            val lifecycle = LocalLifecycleOwner.current.lifecycle
            val window = LocalWindowInfo.current
            val view = LocalView.current
            val layer = ui.page
            val latest by rememberUpdatedState(field)
            val available by rememberUpdatedState(ready)
            var pending by remember { mutableStateOf<CompletableDeferred<Boolean>?>(null) }
            val verify = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
                pending?.complete(it.resultCode == Activity.RESULT_OK)
            }
            fun present() = available && field == latest && ui.page === layer && ui.gateway.writable &&
                view.isAttachedToWindow && view.hasWindowFocus() && window.isWindowFocused &&
                lifecycle.currentState == Lifecycle.State.RESUMED && lock?.isDeviceSecure == true && !lock.isDeviceLocked
            DisposableEffect(layer) { onDispose { pending?.complete(false); pending = null } }
            return check@{
                if (field == null || !field.mayShow || ui.demo || ui.busy || pending != null) return@check
                if (lock?.isDeviceSecure != true) {
                    ui.notify("Set an Android screen lock to view a saved value.", true)
                    return@check
                }
                if (!present()) return@check
                val title = "Show " + field.key + "?"
                val detail = "@" + ui.bot + " · Visible for 20 seconds on this device."
                ui.runTask("Verifying your device…") {
                    val grant = CompletableDeferred<Boolean>()
                    pending = grant
                    var cancel: CancellationSignal? = null
                    try {
                        if (Build.VERSION.SDK_INT >= 29) cancel = confirmSystemOwner(context, title, detail, grant)
                        else {
                            val prompt = lock.createConfirmDeviceCredentialIntent(title, detail)
                                ?: problem("Device verification is unavailable.")
                            verify.launch(prompt)
                        }
                        insist(grant.await(), "Device verification canceled.")
                        val approved = EnvironmentUnlock(ui.gateway, field, SystemClock.elapsedRealtime())
                        insist(withTimeoutOrNull(2500L) {
                            while (!present()) delay(35)
                            pending === grant
                        } == true, CHANGED)
                        val value = ui.gateway.showSetting(approved) { pending === grant && present() }
                        if (present()) show(value) else value.clear()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        ui.notify(e.words("Couldn’t display the value. Check access on the gateway."), true)
                    } finally {
                        if (pending === grant) pending = null
                        cancel?.cancel()
                        grant.cancel()
                    }
                }
            }
        }
    }
}

internal class PrivateSetting private constructor(val field: EnvironmentKey, private val value: CharArray) {
    fun display(view: TextView) = view.setText(value, 0, value.size)
    fun clear() = value.fill('\u0000')
    override fun toString() = "PrivateSetting"

    companion object {
        fun take(field: EnvironmentKey, response: JSONObject): PrivateSetting {
            val text = response.remove("value") as? String
            if (!field.mayShow || response.has("key") && response.opt("key") != field.key ||
                response.opt("ok") == false || !response.isNull("error") || text.isNullOrBlank() || text.length > 64_000 ||
                text.any { it.isISOControl() || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' } ||
                field.number && !field.validValue(text)) problem("The gateway didn’t confirm this value.")
            return PrivateSetting(field, text.toCharArray())
        }
    }
}

@Composable
internal fun rememberEnvironmentReview(ui: ServiceUi, field: EnvironmentKey?, ready: Boolean): () -> Unit {
    var shown by remember(ui, ui.page) { mutableStateOf<PrivateSetting?>(null) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val action = EnvironmentUnlock.rememberAction(ui, field, ready) { shown = it }
    val item = shown ?: return action
    fun hide() {
        item.clear()
        shown = null
    }
    DisposableEffect(item, lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_PAUSE) hide() }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); item.clear() }
    }
    LaunchedEffect(item) { delay(20_000L); hide() }
    val state by lifecycle.currentStateAsState()
    if (!ready || !ui.gateway.writable || ui.demo || item.field != field || state != Lifecycle.State.RESUMED) {
        SideEffect { hide() }
        return action
    }
    AlertDialog(
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        onDismissRequest = ::hide,
        title = { Text(item.field.key + " · @" + ui.bot) },
        text = {
            val window = LocalWindowInfo.current
            var focused by remember { mutableStateOf(false) }
            LaunchedEffect(window.isWindowFocused) {
                if (window.isWindowFocused) focused = true else if (focused) hide()
            }
            val ink = MaterialTheme.colorScheme.onSurface.toArgb()
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("This value disappears after 20 seconds or when you leave.")
                if (window.isWindowFocused) AndroidView(factory = { context ->
                    TextView(context).apply {
                        isSaveEnabled = false
                        isSaveFromParentEnabled = false
                        isLongClickable = false
                        setTextIsSelectable(false)
                        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
                        if (Build.VERSION.SDK_INT >= 30)
                            importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
                        if (Build.VERSION.SDK_INT >= 34) setAccessibilityDataSensitive(View.ACCESSIBILITY_DATA_SENSITIVE_YES)
                        else importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                        typeface = android.graphics.Typeface.MONOSPACE
                        textSize = 17f
                    }
                }, modifier = Modifier.fillMaxWidth(), onReset = null, onRelease = { it.text = "" }, update = {
                    it.setTextColor(ink)
                    item.display(it)
                })
            }
        },
        confirmButton = { TextButton(::hide) { Text("Hide value") } }
    )
    return action
}
