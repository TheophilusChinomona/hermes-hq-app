package com.hqbot.android.services

import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.hqbot.android.GatewayError
import kotlinx.coroutines.*

private const val EXPIRED = "This link expired. Start again."

private class TelegramAttempt(val link: TelegramLink) {
    var pending by mutableStateOf(true)
    var owner by mutableStateOf<TelegramOwner?>(null)
    var waiting by mutableStateOf(false)
    var inputs by mutableStateOf("")
    var now by mutableLongStateOf(System.currentTimeMillis())
    var uncertain by mutableStateOf(false)
    // Once a request leaves this screen, disposal must never race it with a DELETE.
    var releaseOnClose = true
    val expired get() = !pending || link.expired(now)

    fun expire() {
        pending = false
        releaseOnClose = false
        inputs = ""
        owner = null
    }

    suspend fun update(gateway: ServiceGateway) {
        val next = try { gateway.telegramStatus(link) }
        catch (_: TelegramExpired) { expire(); return }
        currentCoroutineContext().ensureActive()
        if (!pending || uncertain || owner != null) return
        waiting = false
        if (next != null) {
            inputs = next.owner
            owner = next
        }
    }

    suspend fun release(gateway: ServiceGateway) {
        if (!releaseOnClose || !gateway.writable || expired || link.expired(System.currentTimeMillis())) return
        releaseOnClose = false
        try { gateway.request(link.path, "DELETE").accepted() }
        catch (error: GatewayError) { if (error.code !in setOf(404, 410)) throw error }
    }
}

@Composable
internal fun TelegramSetup(ui: ServiceUi, before: Channels, channel: Channel) {
    var flow by remember(ui, channel) { mutableStateOf<TelegramAttempt?>(null) }
    val current = flow
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val resumed by lifecycle.currentStateFlow.collectAsState()
    val foreground = resumed.isAtLeast(Lifecycle.State.RESUMED)
    val usable = foreground && ui.gateway.writable && !ui.busy && ui.review == null
    if (current != null) {
        // The pairing belongs to this page, even when the QR item is scrolled off screen.
        LaunchedEffect(current) {
            try {
                lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                    while (current.pending && !current.uncertain) {
                        current.now = System.currentTimeMillis()
                        if (current.link.expired(current.now)) current.expire()
                        delay(1_000)
                    }
                }
            } finally {
                withContext(NonCancellable) {
                    withTimeoutOrNull(3_000) { runCatching { current.release(ui.gateway) } }
                }
            }
        }
        LaunchedEffect(current, usable, current.pending, current.owner, current.uncertain) {
            if (!usable || current.expired || current.uncertain || current.owner != null) return@LaunchedEffect
            while (isActive && current.pending && current.owner == null) {
                delay(2_000)
                try { current.update(ui.gateway) }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { current.waiting = true }
            }
        }
    }

    ServiceList(ui, refresh = false) {
        section("For @${ui.bot}") {
            if (current == null || current.expired && !current.uncertain) {
                if (current != null) Text(EXPIRED, Modifier.padding(12.dp).testTag("telegram.expired"))
                Hint("Create a temporary link, finish setup in Telegram, then choose who can message your Bot.")
                Action(if (current == null) "Start Telegram setup" else "Start again", enabled = usable) {
                    ui.confirm("Start Telegram setup?", "Request a pairing link for @${ui.bot}.", "Start") {
                        ui.gateway.checkChannel(before, channel)
                        insist(ui.gateway.writable && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED), CHANGED)
                        val answer = ui.gateway.request("$TELEGRAM/start", "POST", obj()).accepted()
                        flow = TelegramAttempt(TelegramLink.read(answer))
                    }
                }
            } else if (current.uncertain) {
                Hint("Check the Telegram channel before trying again. The gateway may already have received your request.", true)
                Action("Return to channel") { ui.done("Check Telegram’s current status.", back = true) }
            } else {
                val ready = current.owner
                if (ready == null) {
                    val link = current.link
                    if (link.link == null) {
                        Hint("The gateway didn’t return a supported Telegram link. Cancel setup and use the channel fields instead.", true)
                    } else {
                        ServiceRow("Open Telegram", icon = Icons.Outlined.OpenInNew, enabled = usable) {
                            ui.website(link.link, "Continue to Telegram?") {
                                !current.expired && !link.expired(System.currentTimeMillis()) && current.owner == null &&
                                    lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && ui.gateway.writable
                            }
                        }
                        if (link.suggested.isNotEmpty()) Hint("Suggested username · " + link.suggested)
                        if (foreground && link.qr != null) TelegramCode(link.qr)
                        link.remaining(current.now)?.let { left ->
                            Text("Expires in $left", Modifier.fillMaxWidth().padding(10.dp).testTag("telegram.time"),
                                textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge)
                        }
                        Hint(if (current.waiting) "Still waiting for Telegram. Checking again…" else "Waiting for Telegram…")
                        Action("Check setup", enabled = usable) {
                            ui.runTask("Checking Telegram…") { current.update(ui.gateway) }
                        }
                    }
                } else {
                    ServiceRow(ready.bot.ifEmpty { "Telegram Bot" }, "Verify the Bot and review the user IDs before enabling it.",
                        Icons.Outlined.SmartToy)
                    Field("Allowed Telegram user IDs", current.inputs, lines = 3, hint = "Use numbers separated by spaces or commas.") {
                        current.inputs = it.take(4096)
                    }
                    val ids = allowedTelegramUsers(current.inputs)
                    val verifiedName = ready.bot.removePrefix("@").matches(Regex("[a-zA-Z0-9_]{1,64}"))
                    if (!verifiedName) Hint("Telegram didn’t identify a Bot. Cancel setup and request another link.", true)
                    Action("Review and enable", enabled = usable && ids != null && verifiedName) {
                        if (ids != null) ui.confirm("Enable Telegram?", "Allow these users to message @${ui.bot} and restart the gateway if needed.\n\n${ids.joinToString()}", "Enable") {
                            ui.gateway.checkChannel(before, channel)
                            val verified = try { ui.gateway.telegramStatus(current.link) }
                                catch (_: TelegramExpired) { current.expire(); problem(EXPIRED) }
                            insist(verified == ready && flow === current && !current.expired && ui.gateway.writable &&
                                lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
                                allowedTelegramUsers(current.inputs) == ids, CHANGED)
                            current.releaseOnClose = false
                            current.uncertain = true
                            val reply = ui.gateway.request(current.link.path + "/apply", "POST",
                                obj("allowed_user_ids" to ids, "profile" to ui.bot)).accepted()
                            verifyTelegram(ready, reply, ui.gateway.channels().rows.singleOrNull { it.id == "telegram" })
                            val restart = !reply.flag("restart_started") &&
                                (reply.flag("needs_restart") || reply.raw("restart_error").isNotBlank())
                            val next = if (restart) ChannelFollowUp.RESTART else ChannelFollowUp.NONE
                            ui.channelSaved("telegram", ChannelChange(next, details("Telegram configured.", restartNote(reply))), back = true)
                        }
                    }
                }
                Hint("Leaving setup cancels the pending link when the gateway is reachable.")
                ServiceRow("Cancel setup", danger = true, enabled = usable) {
                    ui.confirm("Cancel Telegram setup?", "Invalidate this setup link on the gateway.", "Cancel setup", true) {
                        insist(ui.gateway.writable && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED), CHANGED)
                        current.uncertain = true
                        current.release(ui.gateway)
                        ui.done("Telegram setup canceled.", back = true)
                    }
                }
            }
        }
    }
}

@Composable
private fun TelegramCode(value: String) {
    val window = LocalActivity.current?.window ?: return
    DisposableEffect(window) {
        val protected = window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (!protected) window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
    val modules by produceState<com.google.zxing.common.BitMatrix?>(null, value) {
        this.value = withContext(Dispatchers.Default) { runCatching { telegramPixels(value) }.getOrNull() }
    }
    val matrix = modules ?: return
    Column(Modifier.fillMaxWidth().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Canvas(Modifier.sizeIn(maxWidth = 238.dp).fillMaxWidth().aspectRatio(1f)
            .background(Color.White).testTag("telegram.qr").semantics {
                contentDescription = "Scan in Telegram on another device, or use Open Telegram."
            }) {
            // Render whole screen pixels with the encoder's four-module quiet zone.
            val side = minOf(size.width, size.height).toInt() / matrix.width
            val x = (size.width.toInt() - matrix.width * side) / 2
            val y = (size.height.toInt() - matrix.height * side) / 2
            for (row in 0 until matrix.height) for (col in 0 until matrix.width) {
                if (matrix[col, row]) drawRect(Color.Black, Offset((x + col * side).toFloat(), (y + row * side).toFloat()),
                    Size(side.toFloat(), side.toFloat()))
            }
        }
        Text("Scan with Telegram on another device.", Modifier.padding(top = 10.dp), textAlign = TextAlign.Center)
    }
}
