package com.hqbot.android.services

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import android.os.SystemClock
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import org.json.JSONObject

/** Only the create response can supply this value. Never materialize it in a
 * route list, navigation arguments, saved state, a text field or diagnostics. */
internal class WebhookReceipt private constructor(
    val route: String, private val value: CharArray, private val created: Long
) {
    private var retired = false
    fun available(now: Long) = !retired && now - created in 0 until LIFETIME
    fun remaining(now: Long) = (created + LIFETIME - now).coerceIn(0L, LIFETIME)

    fun copy(now: Long, current: () -> Boolean, deliver: (String) -> Unit): Boolean {
        if (!available(now) || !current()) {
            close()
            return false
        }
        retired = true
        return try {
            deliver(String(value))
            true
        } catch (_: Exception) {
            false
        } finally {
            value.fill('\u0000')
        }
    }

    fun close() {
        retired = true
        value.fill('\u0000')
    }

    override fun toString() = "WebhookReceipt"

    companion object {
        const val LIFETIME = 90_000L
        fun take(answer: JSONObject, expected: String, now: Long): WebhookReceipt? {
            val supplied = answer.remove("secret") as? String ?: return null
            if (!webhookName(expected) || answer.raw("name") != expected || answer.opt("ok") == false ||
                supplied.length !in 1..4096 || supplied.isBlank() || supplied.any { it.isISOControl() || it.isWhitespace() } ||
                supplied.all { it == '*' || it == '•' } || supplied.lowercase() in setOf("redacted", "[redacted]")) return null
            return WebhookReceipt(expected, supplied.toCharArray(), now)
        }
    }
}

/** Re-check the form and the scoped route list before creating. There is no
 * retry after a lost receipt. Verify delivery before surfacing a one-time copy. */
internal suspend fun ServiceGateway.createHook(
    before: HookList, form: HookForm, supplied: String?, current: () -> Boolean, now: () -> Long
): WebhookReceipt? {
    insist(!demo && writable && current() && hooks() == before && writable && current(), CHANGED)
    val payload = form.payload(before, supplied)
    val answer = try {
        request(HOOKS, "POST", payload)
    } finally {
        payload.remove("secret")
    }
    val receipt = if (supplied == null) WebhookReceipt.take(answer, form.id, now()) else null
    answer.remove("secret")
    var accepted = false
    try {
        insist(answer.accepted().id("name") == form.id, UNCONFIRMED)
        val after = hooks()
        val row = after.rows.singleOrNull { it.name == form.id }
        insist(writable && current() && after.enabled && row != null && row.enabled && row.signed &&
            row.direct == form.direct && row.deliver == form.deliver && row.destination == form.target &&
            row.events.toSet() == form.eventNames.toSet() && row.skills.toSet() == form.skillNames.toSet(),
            "Couldn’t verify the signed route and its destination. Check Webhooks before trying again.")
        accepted = true
        return receipt
    } finally {
        if (!accepted) receipt?.close()
    }
}

@Composable
internal fun CreatedHookDialog(receipt: WebhookReceipt, ui: ServiceUi, dismiss: (String) -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var result by remember(receipt) { mutableStateOf("") }
    var closed by remember(receipt) { mutableStateOf(false) }
    fun finish(message: String) {
        if (closed) return
        closed = true
        receipt.close()
        dismiss(message)
    }
    DisposableEffect(receipt, lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) finish("Webhook created. The private copy window has closed.")
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            receipt.close()
        }
    }
    LaunchedEffect(receipt) {
        delay(receipt.remaining(SystemClock.elapsedRealtime()))
        finish("Webhook created. The private copy window expired.")
    }
    AlertDialog(
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn, dismissOnClickOutside = false),
        onDismissRequest = { finish("Webhook created and enabled.") },
        title = { Text("Webhook created") },
        text = {
            val window = LocalWindowInfo.current
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(receipt.route + " · @" + ui.bot)
                Text("The route is active. Copy its signing secret once for the sender. Other apps may read the Android clipboard. This copy is available for 90 seconds or until you leave.")
                if (result.isEmpty()) Button(onClick = {
                    val copied = receipt.copy(SystemClock.elapsedRealtime(), {
                        window.isWindowFocused && lifecycle.currentState == Lifecycle.State.RESUMED &&
                            ui.gateway.writable && runCatching { ui.gateway.checkScope() }.isSuccess
                    }) { secret ->
                        val clip = ClipData.newPlainText("HQ Bot", secret)
                        clip.description.extras = PersistableBundle().apply {
                            putBoolean("android.content.extra.IS_SENSITIVE", true)
                        }
                        checkNotNull(context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager).setPrimaryClip(clip)
                    }
                    result = if (copied) "Signing secret copied." else "Couldn’t copy. Check the route on the gateway."
                }) { Text("Copy signing secret") }
                else Text(result, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            }
        },
        confirmButton = {
            TextButton({ finish("Webhook created and enabled.") }) { Text("Done") }
        }
    )
}
