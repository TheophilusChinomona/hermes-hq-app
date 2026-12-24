package com.hqbot.android

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp

/** Each entry is a route name. Never put a pasted address, credential or QR payload on the stack. */
internal fun setupParents(parents: List<String>, current: String, next: String): ArrayList<String> {
    val previous = parents.indexOf(next)
    return ArrayList(when {
        current == next -> parents
        previous >= 0 -> parents.take(previous)
        else -> parents + current
    })
}

internal fun setupHeading(step: String) = when (step) {
    "advanced" -> "Advanced setup"
    "find" -> "Ask your Hermes agent"
    "new" -> "Set up Hermes"
    "where" -> "Which computer runs Hermes?"
    "mac", "linux" -> "Copy the setup command"
    "mac-run", "linux-run" -> "Run the command"
    "mac-connect", "linux-connect" -> "Scan the QR code"
    "windows-link" -> "Connect both devices"
    "windows" -> "Connect to Windows"
    "claw-help" -> "Connect to OpenClaw"
    "manual" -> "Use your own network"
    "update" -> "Update Hermes"
    else -> null
}

internal fun setupProgress(step: String) = when (step) {
    "mac", "linux" -> 1 to 3
    "mac-run", "linux-run" -> 2 to 3
    "mac-connect", "linux-connect" -> 3 to 3
    "windows-link" -> 1 to 2
    "windows" -> 2 to 2
    else -> null
}

// The same public HQ Connect instructions as iPhone. Presented as selectable text.
// There is no execution path or gateway request from this guide.
private const val CONNECT_SOURCE = "https://github.com/mrcharlesiv/hermes-hq/blob/main/connect.sh"
private const val CONNECT = "curl -fsSL https://raw.githubusercontent.com/mrcharlesiv/hermes-hq/main/connect.sh | sh"

internal const val SETUP_GUIDE = "https://hermesagent.com/docs/user-guide/features/webapp-auth"
private const val SERVE_GUIDE = "https://tailscale.com/docs/features/tailscale-serve"

internal val manualConnectionSteps = listOf(
    "On the computer running Hermes, check the Webapp port and sign-in method. Run hermes webapp --status in Terminal.",
    "For Tailscale, sign in to the same account on both devices. Run tailscale serve status and keep any existing shares. For a different HTTPS proxy, use its hostname.",
    "Follow the Webapp sign-in guide for your proxy or Tailscale Serve. For Nous, register the exact HTTPS address before sharing the Webapp.",
    "For a private network with password sign-in, follow the password steps in the guide. Changing a password ends earlier sessions. Restart the gateway if prompted.",
    "Open the address on Android and check for the Hermes sign-in page. Enter the HTTPS address in HQ, including any port. Leave out passwords and temporary codes."
)

internal fun setupInstructions(step: String, limited: Boolean) = when (step) {
    "windows" -> """Please help me connect HQ on Android to this Windows computer over my private Tailscale network.

Check the installed Hermes version and Webapp status. Explain any changes and wait for my confirmation. If you cannot run commands here, stop and explain the steps I can take myself.

Follow the sign-in guide at $SETUP_GUIDE and require sign-in. Preserve existing shares and keep the address private. Do not enable public Funnel. I will enter secrets directly on this computer, never in chat.

Verify the connection and tell me which HTTPS address and sign-in method to use."""
    "manual" -> manualConnectionSteps.mapIndexed { i, stepText -> (i + 1).toString() + ". " + stepText }
        .plus(listOf(SETUP_GUIDE, SERVE_GUIDE)).joinToString("\n\n")
    else -> setupText(limited, step == "find")
}

internal fun setupText(privateNetwork: Boolean, ask: Boolean): String {
    val option = if (privateNetwork) " --private" else ""
    if (!ask) return CONNECT + if (privateNetwork) " -s --" + option else ""
    val reach = if (privateNetwork) "over my private Tailscale network. Keep the address private and help me use the same Tailscale account on both devices"
        else "using my Nous account. Explain the public Tailscale address and Nous sign-in before enabling them"
    return """Please help me connect this computer to the HQ Android app $reach.

Check that you are on the computer running Hermes. If you are on a different computer or inside a container, stop and let me know.

Review the HQ Connect script. Please explain what it would change and wait for my confirmation before running the setup command.

$CONNECT -s -- --agent$option

If HQ Connect reports NEXT STEP, explain what I need to do and wait for me to confirm before continuing. I will complete sign-in myself. Never send passwords, tokens, private files or codes in chat. When setup reports DONE, tell me the HTTPS address to enter in HQ and remind me which account to use."""
}

@Composable
internal fun SetupHelp(
    step: String, open: (String) -> Unit, connect: (Boolean, Boolean, Boolean) -> Unit,
    limited: Boolean, onPrivateNetwork: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    var feedback by remember(step, limited) { mutableStateOf("") }
    var showMessage by rememberSaveable { mutableStateOf(false) }
    val asking = step == "find" || step == "windows"
    val text = setupInstructions(step, limited)
    val content = Modifier.fillMaxWidth().heightIn(min = 48.dp)
    fun help(address: String) {
        if (!external(context, address)) feedback = "Open this page on your computer.\n" + address
    }
    fun copy() {
        feedback = try {
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(
                ClipData.newPlainText("HQ Connect", text))
            if (asking) "Message copied" else if (step == "manual") "Steps copied" else "Command copied"
        } catch (_: Exception) {
            showMessage = true
            "Couldn’t copy. Select the text to copy it manually."
        }
    }
    Box(Modifier.fillMaxSize().testTag("setup." + step), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 520.dp).fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 10.dp)) {
            @Composable fun paragraph(words: String) {
                Text(words, color = muted, modifier = Modifier.padding(vertical = 8.dp))
            }
            @Composable fun next(title: String, action: () -> Unit) {
                Button(action, content.padding(vertical = 5.dp)) { Text(title) }
            }
            @Composable fun address(title: String = "I have the address") {
                next(title) { connect(false, false, false) }
            }
            @Composable fun scan() {
                OutlinedButton({ connect(false, false, true) }, content) { Text("Scan QR code") }
            }
            setupProgress(step)?.let { (number, total) ->
                LinearProgressIndicator(progress = { number.toFloat() / total },
                    modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp))
                Text("Step $number of $total", color = accent, style = MaterialTheme.typography.labelLarge)
            }
            when (step) {
                "advanced" -> {
                    WelcomeChoice("On my computer", "A Mac, Linux, Windows or a server.", Icons.Rounded.Computer) { open("find") }
                    WelcomeChoice("Hermes Cloud", "Sign in or set up a hosted agent.", Icons.Rounded.Cloud) { open("cloud") }
                    WelcomeChoice("OpenClaw", "Scan a QR code or paste a setup code.", Icons.Rounded.Bolt) { connect(true, false, false) }
                    WelcomeChoice("Over SSH", "Reach the dashboard on a computer you control.", Icons.Rounded.Terminal) { open("ssh") }
                    WelcomeChoice("Behind Cloudflare Access", "Use the address and service token.", Icons.Rounded.Shield) {
                        connect(false, true, false)
                    }
                    WelcomeChoice("Private network or proxy", "Use your own VPN or HTTPS address.", Icons.Rounded.Link) { open("manual") }
                    WelcomeChoice("I don’t have Hermes yet", "Choose where to run Hermes.", Icons.Rounded.HelpOutline) { open("new") }
                }
                "new" -> {
                    paragraph("Hermes runs your Bots. HQ connects to it so you can chat from this device.")
                    WelcomeChoice("Start one on Hermes Cloud", "Sign in with Nous and choose a hosted agent.", Icons.Rounded.Cloud) { open("cloud") }
                    WelcomeChoice("Install on a computer", "Open the guide for Mac, Linux or Windows.", Icons.Rounded.Computer) {
                        help("https://hermesagent.com/docs/getting-started/installation")
                    }
                    paragraph("After installation, choose a model and check that Hermes can reply. Keep the computer awake while you connect it to HQ.")
                    next("I’ve installed Hermes") { open("find") }
                }
                "where" -> {
                    WelcomeChoice("On a Mac", "Use HQ Connect in Terminal.", Icons.Rounded.LaptopMac) { open("mac") }
                    WelcomeChoice("On Linux or a server", "Set up on the host running Hermes.", Icons.Rounded.Dns) { open("linux") }
                    WelcomeChoice("On Windows", "Connect over your private network.", Icons.Rounded.DesktopWindows) { open("windows-link") }
                    TextButton({ open("manual") }, content) { Text("Set up the connection manually") }
                }
                "find", "mac", "linux" -> {
                    if (asking) paragraph("On Mac or Linux, copy this request into the chat you already use with your Hermes agent. Review its plan before approving any changes.")
                    else paragraph("Run HQ Connect on the " + (if (step == "mac") "Mac" else "Linux computer") +
                        " that runs Hermes. The command downloads and runs a setup script. It configures background access and adds themes to Hermes Desktop.")
                    Toggle("Use my private Tailscale network", limited,
                        if (limited) "Use the same Tailscale account on both devices. Keep it connected on Android."
                        else "HQ Connect will set up a public address protected by Nous sign-in. Turn this on to keep the address private.",
                        onPrivateNetwork)
                    if (asking) TextButton({ showMessage = !showMessage }, content) {
                        Text(if (showMessage) "Hide the message" else "Show the message")
                    }
                    if (!asking || showMessage) {
                        Surface(shape = MaterialTheme.shapes.large, color = well) {
                            SelectionContainer {
                                Text(text, Modifier.fillMaxWidth().padding(16.dp), style = MaterialTheme.typography.bodyMedium,
                                    fontFamily = if (asking) FontFamily.Default else FontFamily.Monospace)
                            }
                        }
                    }
                    TextButton({ help(CONNECT_SOURCE) }, content) { Text("Review the setup script") }
                    next(if (asking) "Copy message for Hermes" else "Copy command", ::copy)
                    if (feedback.isNotEmpty()) Status(feedback)
                    if (asking) {
                        paragraph("When Hermes gives you the HTTPS address, come back here. Enter passwords only on your computer or the sign-in page.")
                        OutlinedButton({ connect(false, false, false) }, content) { Text("I have the address") }
                        TextButton({ open("where") }, content) { Text("Use Terminal or set up Windows") }
                        TextButton({ runCatching { shareText(context, text) }.onFailure { feedback = "No sharing app is available." } },
                            content) { Text("Share message…") }
                    } else next("Show how to run it") { open("$step-run") }
                }
                "mac-run", "linux-run" -> {
                    paragraph(if (step == "mac-run") "Open Terminal on your Mac. Paste the reviewed command and press Return."
                        else "Use the terminal on your Linux computer or your existing SSH connection. Paste the reviewed command and press Enter.")
                    paragraph("Follow the prompts on that computer. Finish sign-in there, then keep the HTTPS address or QR code on screen.")
                    next("I see the QR code or address") { open(step.substringBefore('-') + "-connect") }
                    TextButton({ open("manual") }, content) { Text("Use my own network instead") }
                }
                "mac-connect", "linux-connect" -> {
                    paragraph("Scan the connection code on your computer or enter its HTTPS address. Review the gateway before signing in.")
                    scan()
                    address()
                }
                "claw-help" -> {
                    paragraph("In your OpenClaw gateway, find the pairing QR code or setup code. Scan it here or paste it into Setup code. A code can grant access to your Bots. Keep it private.")
                    paragraph("Check the gateway address before connecting. If your gateway uses a certificate fingerprint, check it with its owner.")
                    paragraph("If OpenClaw asks for device approval, approve this device on your gateway, then return to HQ and try again.")
                    next("Return to sign-in") { connect(true, false, false) }
                    OutlinedButton({ connect(true, false, true) }, content) { Text("Scan QR code") }
                }
                "windows-link" -> {
                    paragraph("Install Tailscale on your Windows computer and Android device. Sign in to the same account on both devices and check that both are connected.")
                    paragraph("Keep the private network connected while using HQ. If you already have an HTTPS address, you can enter it directly.")
                    next("Both devices are connected") { open("windows") }
                    TextButton({ open("manual") }, content) { Text("Set up the connection manually") }
                    address()
                }
                "windows" -> {
                    paragraph("Send these instructions to the Hermes agent on your Windows computer, then review its plan.")
                    TextButton({ showMessage = !showMessage }, content) {
                        Text(if (showMessage) "Hide the message" else "Show the message")
                    }
                    if (showMessage) SelectionContainer {
                        Text(text, Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.bodyMedium)
                    }
                    next("Copy message for Hermes", ::copy)
                    TextButton({ runCatching { shareText(context, text) }.onFailure { feedback = "No sharing app is available." } },
                        content) { Text("Share message…") }
                    if (feedback.isNotEmpty()) Status(feedback)
                    TextButton({ open("manual") }, content) { Text("Set up the connection manually") }
                    address()
                    scan()
                }
                "manual" -> {
                    SelectionContainer {
                        Column {
                            manualConnectionSteps.forEachIndexed { index, item ->
                                paragraph((index + 1).toString() + ". " + item)
                            }
                        }
                    }
                    OutlinedButton(::copy, content) { Text("Copy steps") }
                    if (feedback.isNotEmpty()) Status(feedback)
                    TextButton({ help(SETUP_GUIDE) }, content) { Text("Read the sign-in guide") }
                    TextButton({ help(SERVE_GUIDE) }, content) { Text("Read the Tailscale Serve guide") }
                    address()
                    scan()
                }
                "update" -> {
                    paragraph("This dashboard cannot sign in to HQ yet. Update Hermes on the computer running it or ask the person managing it to update it.")
                    paragraph("Once the dashboard is running again, return to the same address and try signing in.")
                    TextButton({ help("https://hermesagent.com/docs/") }, content) { Text("Open the Hermes guide") }
                    address("Return to sign-in")
                }
            }
            if (step !in setOf("find", "mac", "linux", "windows", "manual") && feedback.isNotEmpty()) Status(feedback)
        }
    }
}

@Composable
private fun Status(message: String) {
    Text(message, Modifier.semantics { liveRegion = LiveRegionMode.Polite }.padding(vertical = 8.dp))
}
