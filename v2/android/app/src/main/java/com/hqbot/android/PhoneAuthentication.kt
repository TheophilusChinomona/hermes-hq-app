package com.hqbot.android

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.RequiresApi
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.phone.PhoneServiceModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull

private class PhoneChallenge {
    var pending: CompletableDeferred<Boolean>? = null
    var cancel: CancellationSignal? = null
    fun clear() {
        pending?.complete(false)
        pending = null
        cancel?.cancel()
        cancel = null
    }
}

/** A single-use Android system prompt. Never retain an Activity, a credential or a successful
 * grant in the account model. The call coordinator checks the original request again on return. */
@Suppress("DEPRECATION")
@Composable internal fun PhoneAuthentication(m: HqModel, service: PhoneServiceModel) {
    val context = LocalContext.current
    val lock = remember(context) { context.getSystemService(KeyguardManager::class.java) }
    val activity = LocalLifecycleOwner.current.lifecycle
    val window = LocalWindowInfo.current
    val view = LocalView.current
    val attempt = remember(service, view) { PhoneChallenge() }
    val confirm = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        attempt.pending?.complete(it.resultCode == Activity.RESULT_OK)
    }
    DisposableEffect(service, view, activity, window) {
        fun present() = m.phones.service === service && view.isAttachedToWindow && window.isWindowFocused &&
            view.hasWindowFocus() && activity.currentState.isAtLeast(Lifecycle.State.RESUMED) && !lock.isDeviceLocked
        m.phones.visible = ::present
        m.phones.approve = verify@{ request ->
            if (!present() || attempt.pending != null || m.phones.owner() != request.owner) return@verify false
            if (!lock.isDeviceSecure) {
                m.notice = "Set an Android screen lock to approve phone changes."
                return@verify false
            }
            val grant = CompletableDeferred<Boolean>()
            attempt.pending = grant
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    attempt.cancel = confirmSystemOwner(context, request.title, "Phone calls · " + request.owner.profile, grant)
                } else {
                    val intent = lock.createConfirmDeviceCredentialIntent(request.title, "Phone calls · " + request.owner.profile)
                        ?: return@verify false
                    confirm.launch(intent)
                }
                if (!grant.await()) return@verify false
                // The system can deliver its result before focus returns to the host.
                withTimeoutOrNull(2500L) {
                    while (!present()) delay(32)
                    m.phones.owner() == request.owner && attempt.pending === grant
                } == true
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { false }
            finally { if (attempt.pending === grant) attempt.clear() }
        }
        onDispose {
            attempt.clear()
            m.phones.visible = null
            m.phones.approve = null
        }
    }
}

@RequiresApi(29)
@Suppress("DEPRECATION")
internal fun confirmSystemOwner(context: Context, title: String, subtitle: String,
                                grant: CompletableDeferred<Boolean>): CancellationSignal {
    val prompt = BiometricPrompt.Builder(context)
        .setTitle(title)
        .setSubtitle(subtitle)
        .setConfirmationRequired(true)
    if (Build.VERSION.SDK_INT >= 30) prompt.setAllowedAuthenticators(
        BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
    else prompt.setDeviceCredentialAllowed(true)
    val cancel = CancellationSignal()
    prompt.build().authenticate(cancel, context.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { grant.complete(true) }
        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) { grant.complete(false) }
    })
    return cancel
}
