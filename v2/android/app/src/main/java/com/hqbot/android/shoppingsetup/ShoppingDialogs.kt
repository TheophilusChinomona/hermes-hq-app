package com.hqbot.android.shoppingsetup

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

internal val Change.destructive get() = this == Change.Disconnect || this == Change.Remove

internal val Change.label: String
    get() = when (this) {
        Change.Connect -> "Connect Stripe Link"
        Change.Repair -> "Repair Link setup"
        Change.Reconnect -> "Reconnect Link"
        Change.Manage -> "Link settings"
        Change.Disconnect -> "Disconnect Link"
        Change.Install -> "Set up Shop Pay"
        Change.SignIn -> "Sign in to Shop"
        Change.SignInAgain -> "Sign in again"
        Change.Enable -> "Turn on Shop Pay"
        Change.Disable -> "Turn off Shop Pay"
        Change.Remove -> "Disconnect Shop Pay"
    }

private val Change.confirmLabel: String
    get() = when (this) {
        Change.Connect, Change.Repair, Change.Reconnect -> "Start Link setup"
        Change.Manage -> "Open app.link.com"
        Change.Disconnect -> "Confirm disconnect"
        Change.Install -> "Install Shop Pay"
        Change.Remove -> "Remove connector"
        Change.SignIn, Change.SignInAgain -> "Start Shop sign-in"
        else -> label
    }

private val Change.explanation: String
    get() = when (this) {
        Change.Connect, Change.Repair, Change.Reconnect ->
            "Hermes may install the Link command-line tool and configure the shopping connector on the gateway. " +
                "The account you connect is shared by Bots using Link on this gateway."
        Change.Manage ->
            "Open app.link.com in your browser to manage your Link account. Check which account is signed in there."
        Change.Disconnect ->
            "Sign this gateway out of Link for every Bot that uses it. Your Link account stays open."
        Change.Install ->
            "Install the official connector from mcp.shop.com for @default. This enables shopping tools. " +
                "Signing in to Shop is a separate step."
        Change.SignIn, Change.SignInAgain ->
            "Connect your Shop account to @default. This can give the Bot access to saved addresses and order history. " +
                "Review the account and permissions in Shop."
        Change.Enable ->
            "Allow @default to use the Shop connector again. An existing Shop sign-in may still be active."
        Change.Disable ->
            "Stop @default from using Shop Pay. Turning off the connector keeps its settings and any existing sign-in."
        Change.Remove ->
            "Remove the Shop Pay connector for @default. To revoke provider access as well, manage the grant in Shop."
    }

@Composable
private fun SetupDialog(
    title: String,
    tag: String,
    demo: Boolean,
    busy: Boolean,
    dismiss: () -> Unit,
    content: @Composable ColumnScope.(FocusRequester) -> Unit,
) {
    val safeFocus = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    Dialog(
        onDismissRequest = dismiss,
        properties = DialogProperties(
            securePolicy = if (demo) SecureFlagPolicy.Inherit else SecureFlagPolicy.SecureOn,
        ),
    ) {
        Surface(
            Modifier.widthIn(max = 480.dp).fillMaxWidth().testTag(tag).onEscape(dismiss),
            shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh,
        ) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                if (demo) Text("Demo · No external actions", color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.labelLarge)
                content(safeFocus)
            }
        }
        LaunchedEffect(Unit) {
            if (input.inputMode == InputMode.Keyboard && !busy) safeFocus.requestFocus()
        }
    }
}

private val actionSize get() = Modifier.fillMaxWidth().heightIn(min = 48.dp)

@Composable
internal fun ChangeDialog(
    review: Review,
    demo: Boolean,
    busy: Boolean,
    dismiss: () -> Unit,
    confirm: () -> Unit,
) {
    val change = review.change
    val tag = "${change.provider.tag}.review"
    val title = if (change == Change.Manage) "Open Link settings?" else "${change.label}?"
    SetupDialog(title, tag, demo, busy, dismiss) { focus ->
        Text(change.explanation, style = MaterialTheme.typography.bodyMedium)
        if (change == Change.SignInAgain || change == Change.Reconnect) {
            Text("Signing in with a different account may replace the current connection.",
                style = MaterialTheme.typography.bodyMedium)
        }
        Button(
            onClick = confirm, modifier = actionSize.testTag("$tag.confirm"), enabled = !busy,
            colors = if (change.destructive) ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.error,
                contentColor = MaterialTheme.colorScheme.onError,
            ) else ButtonDefaults.buttonColors(),
        ) {
            Text(when {
                busy -> "Checking settings…"
                demo && change == Change.Manage -> "View demo settings"
                else -> change.confirmLabel
            })
        }
        TextButton(onClick = dismiss, modifier = actionSize.focusRequester(focus).testTag("$tag.cancel")) {
            Text("Cancel")
        }
    }
}

private fun Waiting.instruction(demo: Boolean): String = when {
    stage == Stage.Installing -> "Installing the Link tool on the gateway. Check again to see when it’s ready."
    stage == Stage.Configuring -> "Configuring Link on the gateway. Check again to continue."
    stage == Stage.Blocked && provider == Provider.Shop ->
        "HQ couldn’t verify this sign-in page. Cancel this sign-in, then connect Shop Pay in HQ on your gateway computer."
    stage == Stage.Blocked ->
        "HQ couldn’t verify the Link sign-in page or phrase. Cancel setup and try again from this gateway."
    stage == Stage.Waiting -> "Shop is preparing sign-in. Check again for the next step."
    opened && demo -> "The demo response is ready. Check the result to update this account."
    opened -> "After you finish in your browser, return here and check your sign-in."
    provider == Provider.Link ->
        "Continue only if the phrase on Link’s sign-in page matches this one. Never share it in chat."
    else -> "Check the Shop account and permissions in your browser. Return here to check your sign-in."
}

@Composable
internal fun ProgressDialog(
    waiting: Waiting,
    section: ProviderView,
    demo: Boolean,
    dismiss: () -> Unit,
    open: (Boolean) -> Unit,
    check: () -> Unit,
    cancel: () -> Unit,
    stopHere: () -> Unit,
) {
    val link = waiting.provider == Provider.Link
    val title = if (link) "Stripe Link setup" else "Shop Pay sign-in"
    val tag = "${waiting.provider.tag}.setup"
    val canOpen = waiting.stage == Stage.Authorize && !waiting.opened && waiting.host != null
    val enabled = !section.busy
    val colors = MaterialTheme.colorScheme
    SetupDialog(title, tag, demo, section.busy, dismiss) { focus ->
        Text(waiting.instruction(demo), Modifier.testTag("$tag.step"), style = MaterialTheme.typography.bodyMedium)
        if (canOpen && waiting.phrase != null) {
            Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), color = colors.secondaryContainer) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Confirmation phrase", style = MaterialTheme.typography.labelMedium)
                    Text(waiting.phrase, Modifier.testTag("$tag.phrase"), style = MaterialTheme.typography.titleLarge)
                }
            }
        }
        section.notice?.let { Feedback(it, "$tag.notice") }
        if (canOpen) {
            Button(onClick = { open(false) }, enabled = enabled, modifier = actionSize.testTag("$tag.open")) {
                Text(if (demo) "Finish demo sign-in" else "Open ${waiting.host}")
            }
            if (demo) {
                OutlinedButton(onClick = { open(true) }, enabled = enabled, modifier = actionSize.testTag("$tag.error")) {
                    Text("Simulate sign-in error")
                }
            }
        }
        if (waiting.stage != Stage.Blocked) {
            val label = if (!enabled) "Checking…" else if (link) "Check Link status" else "Check sign-in"
            if (canOpen) {
                OutlinedButton(onClick = check, enabled = enabled, modifier = actionSize.testTag("$tag.check")) { Text(label) }
            } else {
                Button(onClick = check, enabled = enabled, modifier = actionSize.testTag("$tag.check")) { Text(label) }
            }
        }
        if (!demo) {
            Text(
                if (link) "Cancelling stops setup here. It may continue on the gateway."
                else "Cancel sign-in to end the gateway request. Leaving this screen only stops checking here.",
                style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant,
            )
        }
        TextButton(onClick = cancel, enabled = enabled, modifier = actionSize.focusRequester(focus).testTag("$tag.cancel")) {
            Text(if (link) "Cancel setup" else "Cancel sign-in")
        }
        if (!link && section.notice?.error == true) {
            TextButton(onClick = stopHere, enabled = enabled, modifier = actionSize.testTag("$tag.stop")) {
                Text("Stop on this device")
            }
        }
        TextButton(onClick = dismiss, modifier = actionSize.testTag("$tag.hide")) {
            Text("Back to accounts")
        }
    }
}
