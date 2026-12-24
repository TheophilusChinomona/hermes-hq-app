package com.hqbot.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.claw.ClawException
import com.hqbot.android.claw.ClawSetup
import com.hqbot.android.claw.number
import com.hqbot.android.claw.str
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder

internal fun external(context: Context, address: String): Boolean {
    val uri = Uri.parse(address)
    if (uri.scheme != "https" || uri.host.isNullOrEmpty() || uri.userInfo != null) return false
    return runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)) }.isSuccess
}

internal fun connectLink(value: String): String {
    if (!Regex("""(?i)hermes://connect/?\?url=[^&#\s]+""").matches(value) || value.length > 1024)
        throw GatewayError("Choose a Hermes connection link.")
    val address = URLDecoder.decode(value.substringAfter('='), "UTF-8")
    if (address.length > 300 || !Regex("""(?i)https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]+(?::\d{1,5})?/?""").matches(address))
        throw GatewayError("The link must contain just one secure gateway address.")
    return gatewayAddress(address)
}

internal fun pairingCode(raw: String): Pair<String, JSONObject> =
    parseSetupCode(raw).let { it.address to it.credentials() }

internal fun parseSetupCode(raw: String): ReviewedGateway {
    try {
        val outer = setupPayload(raw)
        val payload = if (outer.has("setupCode")) {
            require(listOf("token", "password", "bootstrapToken").none(outer::has))
            decodeSetupPayload(outer.str("setupCode"))
        } else outer
        if (payload.has("setupCode") || listOf(outer, payload).any { it.has("deviceToken") || it.has("privateKey") })
            throw GatewayError()
        val expires = listOf(outer, payload).filter { it.has("expiresAtMs") }
            .map { it.number("expiresAtMs") ?: throw GatewayError() }.minOrNull()
        if (expires != null && expires <= timeNow()) {
            throw GatewayError("This setup code has expired. Request another one.")
        }
        val outerPin = outer.takeIf { it.has("tlsFingerprint") }?.let { ClawSetup.fingerprint(it.str("tlsFingerprint")) }
        val innerPin = payload.takeIf { it.has("tlsFingerprint") }?.let { ClawSetup.fingerprint(it.str("tlsFingerprint")) }
        if (outerPin != null && innerPin != null && outerPin != innerPin) throw GatewayError()
        val pin = innerPin ?: outerPin
        val rawUrl = payload.str("url")
        if (payload.has("url")) require(rawUrl.isNotBlank() && !payload.has("host"))
        val address = rawUrl.ifBlank {
            require(payload.opt("tls") == true)
            val host = setupHost(payload.str("host"))
            val portValue = if (payload.has("port")) (payload.number("port") ?: throw GatewayError()) else 18789L
            require(portValue in 1L..65535L)
            "wss://$host:${portValue.toInt()}"
        }.replaceFirst(Regex("^https://", RegexOption.IGNORE_CASE), "wss://")
        require(address.startsWith("wss://", ignoreCase = true))
        val target = gatewayAddress(address, true)
        val key = listOf("bootstrapToken", "password", "token").single { payload.has(it) }
        val result = if (key == "bootstrapToken") {
            val normalized = JSONObject(payload.toString()).apply {
                if (rawUrl.isBlank()) put("url", address)
                if (pin != null) put("tlsFingerprint", pin)
            }
            val parsed = ClawSetup.fromCode(target, normalized.toString())
            obj("bootstrapToken" to parsed.str("bootstrapToken"),
                "tlsFingerprint" to parsed.text("tlsFingerprint").ifEmpty { null })
        } else {
            val secret = payload.str(key)
            require(secret.length in 1..8192 && secret.isNotBlank() && secret.none(Char::isISOControl))
            if (key == "token") require(secret.none(Char::isWhitespace) && '|' !in secret)
            obj(key to secret, "tlsFingerprint" to pin)
        }
        return ReviewedGateway(target, result, expires,
            limited = listOf(outer, payload).any { it.text("access") == "limited" })
    } catch (e: ClawException) {
        if (e.code == "BOOTSTRAP_TOKEN_INVALID") throw GatewayError("This setup code has expired. Request another one.")
        throw GatewayError("Check the secure OpenClaw setup code and try again.")
    } catch (e: Exception) {
        if (e is GatewayError && "expired" in e.message.orEmpty()) throw e
        throw GatewayError("Check the secure OpenClaw setup code and try again.")
    }
}

@Composable internal fun Welcome(model: HqModel) {
    val adding = model.credentialsForm && model.account != null
    val target = model.loginTarget
    var step by rememberSaveable(adding, target?.key) { mutableStateOf(when {
        adding && target?.base?.startsWith("ssh://") == true -> "ssh"
        adding -> "address"
        else -> "welcome"
    }) }
    var parents by rememberSaveable(adding, target?.key) { mutableStateOf<List<String>>(emptyList()) }
    var privateNetwork by rememberSaveable(adding, target?.key) { mutableStateOf(true) }
    var scanNext by remember(target?.key) { mutableStateOf(false) }
    var address by remember(target?.key) { mutableStateOf(target?.base?.takeUnless { it.startsWith("ssh://") }.orEmpty()) }
    var claw by rememberSaveable(target?.key) { mutableStateOf(target?.engine == Engine.OPENCLAW) }
    var advanced by rememberSaveable(target?.key) { mutableStateOf(false) }
    var accessOption by rememberSaveable(adding, target?.key) { mutableStateOf(adding) }
    var accessClient by remember(target?.key) { mutableStateOf("") }
    var accessSecret by remember(target?.key) { mutableStateOf("") }
    var ways by remember(target?.key) { mutableStateOf<SignInWays?>(null) }
    var password by remember(target?.key) { mutableStateOf("") }
    var username by remember(target?.key) { mutableStateOf("") }
    var method by remember(target?.key) { mutableIntStateOf(0) }
    var pair by remember(target?.key) { mutableStateOf<ReviewedGateway?>(null) }
    val context = LocalContext.current
    var scanning by remember(target?.key, model.account?.key, step) { mutableStateOf(false) }
    var nearby by remember(target?.key, model.account?.key, step, claw) { mutableStateOf(false) }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    fun resetAccess() {
        accessClient = ""
        accessSecret = ""
        model.accessChallenge = null
    }
    LaunchedEffect(model.accessChallenge) {
        val challenged = model.accessChallenge ?: return@LaunchedEffect
        if (!claw && step == "address" && challenged == address) {
            focus.clearFocus()
            advanced = true
            accessOption = true
            ways = null
            password = ""
            username = ""
        }
        model.accessChallenge = null
    }
    fun clear() {
        model.clearPairing()
        password = ""
        username = ""
        ways = null
        pair = null
        resetAccess()
        model.loginError = ""
    }
    fun go(next: String) {
        if (model.loginBusy) return
        focus.clearFocus(force = true)
        clear()
        method = 0
        advanced = false
        parents = setupParents(parents, step, next)
        step = next
    }
    fun connect(openClaw: Boolean, access: Boolean, scan: Boolean) {
        if (model.loginBusy) return
        if (openClaw != claw) address = ""
        go("address")
        claw = openClaw
        advanced = access
        accessOption = access || adding
        scanNext = scan
    }
    LaunchedEffect(step, scanNext) {
        if (scanNext && step == "address") {
            scanNext = false
            scanning = true
        }
    }
    fun back() {
        val hadWays = ways != null || pair != null
        model.cancelLogin()
        clear()
        if (hadWays) return
        advanced = false
        if (parents.isNotEmpty()) {
            step = parents.last()
            parents = ArrayList(parents.dropLast(1))
        } else if (adding) model.closeLogin() else step = "welcome"
    }
    fun stage(input: GatewayInput) {
        if (model.loginBusy || step != "address" || model.loginTarget != target || ways != null) return
        val changeEngine = claw != input.openClaw
        clear()
        advanced = false
        claw = input.openClaw
        address = input.address
        pair = input.review
        if (pair != null) method = 2 else if (changeEngine || method == 2) method = 0
    }
    fun paste() {
        if (model.loginBusy || ways != null || pair != null) return
        try { stage(captureGateway(pasteSetupText(context), claw)) }
        catch (e: Exception) { model.loginError = e.notice() }
    }
    fun editAddress(value: String) {
        if (value == address || model.loginBusy || pair != null || ways != null) return
        clear()
        // Android also offers Paste in the text selection menu and on hardware keyboards.
        if (reviewAddressEdit(address, value)) {
            try { stage(captureGateway(value, claw)) }
            catch (e: Exception) { address = ""; model.loginError = e.notice() }
        } else address = value.take(2049)
    }
    BackHandler(enabled = !scanning && !nearby && (step != "welcome" || adding), onBack = ::back)
    if (nearby) {
        val account = model.account?.key
        fun current() = nearby && claw && !scanning && step == "address" && model.account?.key == account &&
            !model.switching && !model.loginBusy && model.loginTarget == target && pair == null && ways == null
        com.hqbot.android.nearby.NearbyGateways(
            demo = model.engine == Engine.DEMO,
            current = ::current,
            onSelect = { endpoint ->
                if (!current() || !model.inForeground || !endpoint.startsWith("wss://")) false
                else try {
                    val input = captureGateway(endpoint, true)
                    if (input.address != endpoint || input.review != null) false else {
                        stage(input)
                        true
                    }
                } catch (_: Exception) { false }
            },
            onClose = { nearby = false },
        )
    }
    if (scanning) {
        val account = model.account?.key
        fun current() = scanning && model.account?.key == account && step == "address" &&
            !model.switching && !model.loginBusy && model.loginTarget == target && ways == null
        com.hqbot.android.scan.SetupScanner(
            demo = model.engine == Engine.DEMO,
            current = ::current,
            onCode = { raw ->
                if (!current() || !model.inForeground) false
                else try {
                    val input = captureGateway(raw, claw)
                    stage(input)
                    true
                } catch (_: Exception) { false }
            },
            onClose = { scanning = false },
        )
    }
    if (step == "cloud") {
        CloudHost(model, welcome = true, onClose = ::back)
        return
    }
    if (step == "welcome") {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val split = maxWidth >= 650.dp && maxWidth > maxHeight * .95f
            val artHeight = minOf(maxWidth * .94f, maxOf(maxWidth * .54f, maxHeight * .34f))
            val choose: @Composable () -> Unit = {
                Column(Modifier.widthIn(max = 460.dp).fillMaxWidth().padding(horizontal = 20.dp, vertical = 14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Welcome to HQ", fontWeight = FontWeight.Bold, fontSize = 32.sp, lineHeight = 38.sp,
                        letterSpacing = (-.9).sp, textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() })
                    Spacer(Modifier.height(8.dp))
                    Text("Your Bot runs on a computer or in the cloud. HQ brings its chats to this device.",
                        color = muted, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 360.dp))
                    Spacer(Modifier.height(18.dp))
                    WelcomeChoice("I have an address", "Enter a Hermes link and sign in.", Icons.Rounded.Link) {
                        connect(false, false, false)
                    }
                    WelcomeChoice("Help me connect my Bot", "Find the address on my computer.", Icons.Rounded.Computer) { go("find") }
                    WelcomeChoice("I’m starting from scratch", "Set up Hermes on a computer or in the cloud.", Icons.Rounded.AutoAwesome) { go("new") }
                    TextButton({ connect(true, false, false) }) {
                        Icon(Icons.Rounded.Bolt, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Connect to OpenClaw")
                    }
                    TextButton({ go("advanced") }) {
                        Text("Advanced setup · Cloud, SSH & more", textAlign = TextAlign.Center)
                    }
                    if (model.accounts.isNotEmpty()) TextButton({ go("saved") }) { Text("Saved gateways") }
                    Row(horizontalArrangement = Arrangement.Center) {
                        TextButton({ go("guide") }) { Text("HQ 2 guide") }
                        TextButton(model::demo) { Text("Try a sample workspace") }
                    }
                    if (model.loginError.isNotEmpty()) Text(model.loginError, color = MaterialTheme.colorScheme.error)
                }
            }
            if (split) {
                Row(Modifier.fillMaxSize()) {
                    Image(painterResource(R.drawable.dawn), null, Modifier.fillMaxHeight().weight(.44f), contentScale = ContentScale.Crop)
                    Column(Modifier.fillMaxHeight().weight(.56f).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) { choose() }
                }
            } else Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
                Image(painterResource(R.drawable.dawn), null, Modifier.fillMaxWidth().height(artHeight), contentScale = ContentScale.Crop,
                    alignment = Alignment.Center)
                choose()
            }
        }
        return
    }
    Column(Modifier.fillMaxSize()) {
        if (step == "address" && !adding) Box(Modifier.padding(start = 6.dp, top = 6.dp)) {
            ActionIcon("Back", Icons.AutoMirrored.Rounded.ArrowBack, ::back)
        } else Header(setupHeading(step) ?: when (step) {
            "guide" -> "HQ 2 guide"; "saved" -> "Gateways"; "ssh" -> "Over SSH"
            else -> if (target != null) "Sign in again" else if (adding) "Add gateway" else "Connect"
        }, back = ::back)
        if (setupHeading(step) != null) key(step) {
            SetupHelp(step, ::go, ::connect, privateNetwork) { privateNetwork = it }
        } else when (step) {
            "guide" -> Guide(model)
            "ssh" -> SshSetup(model)
            "saved" -> model.accounts.forEach { item -> LinkRow(item.name, "gateway", item.engine.name, { model.switch(item) }) }
            else -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 14.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                SetupPortrait()
                Spacer(Modifier.height(12.dp))
                Text(if (claw) "Connect to OpenClaw" else if (adding && target == null) "Add another Hermes." else "Sign in to Hermes.", fontSize = 32.sp,
                    lineHeight = 38.sp, letterSpacing = (-.9).sp, modifier = Modifier.padding(horizontal = 16.dp)
                        .semantics { heading() }, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                Text(when {
                    pair != null -> "Check the gateway address before pairing this device."
                    claw && method == 2 -> "Enter the setup code from your gateway’s pairing message."
                    claw -> "Enter the gateway address and choose a sign-in method."
                    ways != null -> "Choose how you want to sign in."
                    else -> "Paste or type the address of your Hermes, then sign in."
                }, modifier = Modifier.widthIn(max = 390.dp).padding(horizontal = 30.dp, vertical = 10.dp),
                    color = muted, textAlign = TextAlign.Center)
                Spacer(Modifier.height(12.dp))
                Column(Modifier.widthIn(max = 490.dp).fillMaxWidth()) {
                    val editable = !model.loginBusy && ways == null && pair == null
                    if (editable) Segments(listOf("Hermes", "OpenClaw"), if (claw) 1 else 0) {
                        if ((it == 1) != claw && !model.loginBusy) {
                            clear(); claw = it == 1; address = ""; method = 0; advanced = false
                        }
                    }
                    Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        val access = if (advanced && !claw)
                            obj("accessClient" to accessClient.trim(), "accessSecret" to accessSecret) else JSONObject()
                        if (pair != null) ReviewedAddress(pair!!)
                        else if (!claw || method != 2) SetupField(address, false, editable, ::paste, ::editAddress)
                        if (!claw && ways == null) {
                            if (advanced) {
                                Input("Access client ID", accessClient, enabled = !model.loginBusy) { accessClient = it }
                                Input("Access client secret", accessSecret, secret = true, enabled = !model.loginBusy) { accessSecret = it }
                            }
                            Button({
                                try {
                                    val raw = address.trim()
                                    address = if (raw.startsWith("hermes:", true)) connectLink(raw) else gatewayAddress(raw)
                                    model.inspect(address, access) { ways = it }
                                } catch (e: Exception) { model.loginError = e.notice() }
                            }, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = address.isNotBlank() && !model.loginBusy) { Text("Continue") }
                            if (editable && accessOption) {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceEvenly) {
                                    if (adding) TextButton({ go("ssh") }, Modifier.weight(1f)) { Text("Connect over SSH", textAlign = TextAlign.Center) }
                                    TextButton({
                                        resetAccess()
                                        advanced = !advanced
                                    }, Modifier.weight(1f)) { Text(if (advanced) "Hide Cloudflare Access" else "Cloudflare Access",
                                        textAlign = TextAlign.Center) }
                                }
                            }
                        } else if (claw) {
                            if (pair == null) {
                                if (!model.loginBusy) Segments(listOf("Token", "Password", "Setup code"), method) {
                                    if (!model.loginBusy && method != it) { clear(); method = it }
                                }
                                if (method == 2) SetupField(password, true, editable, ::paste) {
                                    password = it.take(16_385)
                                    model.loginError = ""
                                } else Input(if (method == 0) "Gateway token" else "Password", password, true, editable) {
                                    password = it
                                    model.clearPairing()
                                    model.loginError = ""
                                }
                            }
                            Button({
                                try {
                                    val review = pair
                                    if (method == 2 && review == null) {
                                        val parsed = parseSetupCode(password)
                                        stage(GatewayInput(parsed.address, true, parsed))
                                    } else {
                                        val secret = if (review == null) obj((if (method == 1) "password" else "token") to password)
                                        else {
                                            check(review.address == address)
                                            review.credentials()
                                        }
                                        model.connectClaw(address, secret)
                                    }
                                } catch (e: Exception) {
                                    if (pair != null) clear()
                                    model.loginError = e.notice()
                                }
                            }, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = !model.loginBusy &&
                                (pair != null || password.isNotBlank() && (method == 2 || address.isNotBlank()))) {
                                Text(if (method == 2 && pair == null) "Review gateway" else "Connect")
                            }
                            if (pair != null) TextButton({ clear() }, enabled = !model.loginBusy) { Text("Use a different code") }
                        } else ways?.let { options ->
                            options.browser?.let { provider ->
                                Button({ model.browser(options, access) { url ->
                                    if (!external(context, url)) throw GatewayError("A browser is required to sign in.")
                                } }, Modifier.fillMaxWidth().heightIn(min = 50.dp), enabled = !model.loginBusy) {
                                    Text("Sign in with " + if (provider == "nous") "Nous" else provider)
                                }
                            }
                            if (options.password != null) {
                                Input("Username", username, enabled = !model.loginBusy) { username = it }
                                Input("Password", password, true, !model.loginBusy) { password = it }
                                Button({ model.password(options, access, username, password) },
                                    Modifier.fillMaxWidth().heightIn(min = 50.dp),
                                    enabled = username.isNotBlank() && password.isNotEmpty() && !model.loginBusy) { Text("Sign in") }
                            }
                            TextButton({ clear() }, enabled = !model.loginBusy) { Text("Change address") }
                        }
                        if (editable) OutlinedButton(onClick = {
                            focus.clearFocus(force = true)
                            model.loginError = ""
                            scanning = true
                        }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            Icon(Icons.Rounded.QrCodeScanner, null, Modifier.size(20.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Scan QR code")
                        }
                        if (editable && claw && method != 2) TextButton({
                            focus.clearFocus(force = true)
                            model.loginError = ""
                            nearby = true
                        }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            Icon(Icons.Rounded.WifiFind, null, Modifier.size(20.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Nearby gateways")
                        }
                        if (model.loginBusy) {
                            LinearProgressIndicator(Modifier.fillMaxWidth())
                            TextButton(model::cancelLogin) { Text("Cancel") }
                        }
                        if (model.loginError.isNotEmpty()) Text(model.loginError, color = MaterialTheme.colorScheme.error)
                        if (model.loginError == GATEWAY_UPDATE_NEEDED && !model.loginBusy) {
                            TextButton({ go("update") }) { Text("How to update Hermes") }
                        }
                        if (!model.loginBusy) TextButton({ go(if (claw) "claw-help" else "find") }, Modifier.align(Alignment.CenterHorizontally)) {
                            Text("Need help connecting?")
                        }
                    }
                }
            }
        }
    }
}

/** Center the sign-in portrait on the same point in the original 720 × 900 artwork as HQ for iPhone. */
@Composable private fun SetupPortrait() {
    val side = 66.dp
    Box(Modifier.size(side).clip(androidx.compose.foundation.shape.CircleShape), contentAlignment = Alignment.Center) {
        Image(painterResource(R.drawable.dawn), null,
            Modifier.offset(y = side * (95f / 360f)).requiredSize(side * 2f, side * 2.5f),
            contentScale = ContentScale.FillBounds)
    }
}

@Composable private fun SetupField(
    text: String, code: Boolean, editable: Boolean, paste: () -> Unit, change: (String) -> Unit
) {
    OutlinedTextField(text, change, label = { Text(if (code) "Setup code" else "Gateway address") },
        modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp), enabled = editable, singleLine = true,
        placeholder = { Text(if (code) "Paste your setup code" else "https://…") },
        trailingIcon = if (editable) ({ TextButton(onClick = paste) { Text("Paste") } }) else null,
        visualTransformation = if (code) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(
            autoCorrectEnabled = false, keyboardType = if (code) KeyboardType.Password else KeyboardType.Uri),
    )
}

@Composable private fun ReviewedAddress(review: ReviewedGateway) {
    Surface(Modifier.fillMaxWidth(), color = well, shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Gateway address", color = muted, style = MaterialTheme.typography.labelLarge)
            Text(review.address, fontWeight = FontWeight.SemiBold)
            if (review.temporary) Text("This code pairs this device with the gateway.", color = muted)
            if (review.limited) Text("This code grants limited access.", color = muted)
            if (review.fingerprint.isNotEmpty()) {
                Text("Certificate pin", style = MaterialTheme.typography.labelLarge, color = muted)
                Text(review.fingerprint, style = MaterialTheme.typography.bodySmall,
                    fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
            }
        }
    }
}

@Composable internal fun Input(label: String, text: String, secret: Boolean = false, enabled: Boolean = true,
                               keyboard: KeyboardType = KeyboardType.Text, onChange: (String) -> Unit) {
    OutlinedTextField(text, onChange, label = { Text(label) }, modifier = Modifier.fillMaxWidth(), singleLine = true,
        shape = RoundedCornerShape(16.dp), enabled = enabled,
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else keyboard))
}

@Composable internal fun WelcomeChoice(title: String, detail: String, image: ImageVector, choose: () -> Unit) {
    Surface(onClick = choose, shape = RoundedCornerShape(19.dp), color = well,
        modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
        Row(Modifier.padding(horizontal = 15.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).background(accent.copy(alpha = .10f), RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center) { Icon(image, null, tint = accent) }
            Spacer(Modifier.width(13.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Text(detail, fontSize = 14.sp, lineHeight = 19.sp, color = muted)
            }
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = muted)
        }
    }
}

@Composable internal fun Guide(model: HqModel) {
    val context = LocalContext.current
    val topics = remember {
        JSONArray(context.assets.open("guide.json").bufferedReader().use { it.readText() })
            .objects().filterNot { it.text("id") == "import" }
    }
    var opened by rememberSaveable { mutableStateOf(model.prefs.text("guide")) }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 20.dp)) {
        if (model.engine == Engine.DEMO) {
            val expanded = opened == "samples"
            LinkRow("Sample commands", detail = "Type / in a chat to find a sample", onClick = {
                opened = if (expanded) "" else "samples"
            }, trailing = { Icon(if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null) })
            if (expanded) sampleCommands.forEach { (name, description) ->
                Column(Modifier.padding(start = 24.dp, end = 22.dp, bottom = 12.dp)) {
                    Text(name, fontWeight = FontWeight.SemiBold)
                    Text(description, color = muted)
                }
            }
        }
        topics.forEach { topic ->
            val key = topic.text("id")
            val expanded = opened == key
            LinkRow(topic.text("title"), onClick = {
                opened = if (expanded) "" else key
                model.set("guide", opened)
            }, trailing = { Icon(if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null) })
            if (expanded) topic.rows("steps").forEach { step ->
                val body = step.text("mobile", "text")
                if (body.isNotBlank()) Column(Modifier.padding(start = 24.dp, end = 22.dp, bottom = 14.dp)) {
                    Text(step.text("label"), fontWeight = FontWeight.SemiBold)
                    Text(body, color = muted)
                }
            }
        }
    }
}
