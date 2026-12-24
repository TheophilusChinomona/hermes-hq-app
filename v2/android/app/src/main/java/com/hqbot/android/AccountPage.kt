package com.hqbot.android

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private data class PersonBadge(val name: String, val image: ImageBitmap?)
private val LocalPerson = compositionLocalOf<PersonBadge?> { null }

@Composable
internal fun WithDevicePerson(m: HqModel, content: @Composable () -> Unit) {
    val person = remember(m.prefs) { DevicePerson.parse(m.prefs) }
    if (person.empty) {
        CompositionLocalProvider(LocalPerson provides null, content = content)
    } else {
        val photo = key(person.photo) {
            produceState<ImageBitmap?>(null) {
                if (person.photo.isNotBlank())
                    value = withContext(Dispatchers.Default) { decodePortrait(person.photo)?.asImageBitmap() }
            }
        }
        CompositionLocalProvider(LocalPerson provides PersonBadge(person.name, photo.value), content = content)
    }
}

@Composable
internal fun MyMessageLabel() {
    val me = LocalPerson.current ?: return
    Row(Modifier.padding(end = 5.dp, bottom = 4.dp).testTag("account.attribution"),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(me.name.ifBlank { "You" }, color = muted, style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.weight(1f, fill = false))
        me.image?.let { Image(it, null, Modifier.size(24.dp).clip(CircleShape), contentScale = ContentScale.Crop) }
    }
}

@Composable
internal fun AccountPage(m: HqModel) {
    val account = m.account ?: return
    var review by remember { mutableStateOf<RemovalReview?>(null) }
    var editing by remember { mutableStateOf(false) }
    val profile = remember(m.prefs) { DevicePerson.parse(m.prefs) }
    val status = when (m.link) {
        LinkState.ONLINE -> "Connected"
        LinkState.OFFLINE -> "Offline"
        LinkState.SIGN_IN -> "Sign in again"
        LinkState.CONNECTING, LinkState.STARTING -> "Connecting…"
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("account.details")) {
        Section("Gateway")
        LinkRow(account.name, "gateway", account.displayAddress)
        Box(Modifier.semantics(mergeDescendants = true) {}) {
            LinkRow("Signed in as", "profile", account.accountLabel)
        }
        LinkRow("Status", "status", if (m.engine == Engine.DEMO) "Sample workspace" else status)
        Section("On this device")
        LinkRow("Chat display name", "chat", profile.name.ifBlank { "You" }, onClick = { editing = true },
            trailing = if (profile.photo.isNotEmpty()) ({
                Face(Bot("local-person", "You", photo = profile.photo), 38.dp)
            }) else null)
        Text("Your name and photo appear beside your messages on this device. They stay out of prompts, shared settings and exports.",
            Modifier.padding(horizontal = 20.dp, vertical = 6.dp), style = MaterialTheme.typography.bodyMedium, color = muted)
        Spacer(Modifier.height(10.dp))
        if (m.engine == Engine.DEMO) {
            LinkRow("Leave sample workspace", "close", onClick = { m.switch(m.accounts.firstOrNull()) })
        } else {
            LinkRow("Sign in again", "access", onClick = { m.openLogin(account) })
            TextButton({ review = m.removalReview(account) }, Modifier.padding(horizontal = 8.dp)
                .testTag("account.signOut"), enabled = !m.switching) {
                Text("Sign out", color = MaterialTheme.colorScheme.error)
            }
        }
    }
    if (editing) PersonEditor(m, account, profile) { editing = false }
    review?.let { RemovalDialog(m, it) { review = null } }
}

@Composable
internal fun RemovalDialog(m: HqModel, review: RemovalReview, dismiss: () -> Unit) {
    AlertDialog(onDismissRequest = dismiss, title = { Text(review.title) },
        text = { Text(review.detail, Modifier.verticalScroll(rememberScrollState())) },
        confirmButton = {
            TextButton({ dismiss(); m.forget(review) }, Modifier.testTag("account.remove.confirm"),
                enabled = !m.switching && m.inForeground && review == m.removalReview(review.target)) {
                Text(review.action, color = MaterialTheme.colorScheme.error)
            }
        }, dismissButton = { TextButton(dismiss) { Text("Cancel") } })
}

@Composable
private fun PersonEditor(m: HqModel, owner: Account, initial: DevicePerson, close: () -> Unit) {
    var name by remember { mutableStateOf(initial.name) }
    var photo by remember { mutableStateOf(initial.photo) }
    var preparing by remember { mutableStateOf(false) }
    val picker = rememberPortraitPicker(m,
        { m.account == owner && !m.switching && m.nav.page == ACCOUNT_DETAIL },
        { preparing = it }, { photo = it })
    val valid = if (name.isBlank()) "" else gatewayLabel(name)
    val change = DevicePerson(valid.orEmpty(), photo)
    AlertDialog(onDismissRequest = close, title = { Text("On this device") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Only for your messages on " + owner.name + ". Your sign-in stays the same.")
                Input("Display name", name) { name = it }
                if (valid == null) Text("Use up to 64 characters without private codes or links.", color = MaterialTheme.colorScheme.error)
                else if (valid.isBlank()) Text("Leave blank to use You.", color = muted)
                if (photo.isNotBlank()) Face(Bot("local-person", "You", photo = photo), 58.dp)
                if (preparing) LinearProgressIndicator(Modifier.fillMaxWidth())
                TextButton(picker,
                    enabled = !preparing) { Text(if (photo.isBlank()) "Choose photo" else "Replace photo") }
                if (photo.isNotBlank()) TextButton({ photo = "" }, enabled = !preparing) { Text("Remove photo") }
            }
        },
        confirmButton = {
            TextButton({
                if (m.account == owner && m.nav.page == ACCOUNT_DETAIL && !m.switching) {
                    m.set(DEVICE_PERSON, change.json())
                    close()
                }
            }, enabled = !preparing && valid != null && initial != change && m.account == owner && !m.switching) { Text("Save") }
        }, dismissButton = { TextButton(close) { Text("Cancel") } })
}
