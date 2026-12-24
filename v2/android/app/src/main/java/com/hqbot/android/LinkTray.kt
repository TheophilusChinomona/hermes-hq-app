package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable internal fun LinkEditor(model: HqModel, ref: ThreadRef, dismiss: () -> Unit) {
    val account = model.account?.key
    val focus = remember { FocusRequester() }
    var address by remember(account, ref.key) { mutableStateOf("") }
    val url = remember(address) { attachmentUrl(address) }
    fun add() {
        if (url == null || account != model.account?.key || ref.key != model.selected?.key ||
            model.nav.page != "conversation" || model.sending[ref.key] == true) return
        model.attachLink(url)
        dismiss()
    }
    AlertDialog(onDismissRequest = dismiss, title = { Text("Add link") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("The full address goes to your Bot when you send this message. Check it for private details.")
            OutlinedTextField(address, { address = it }, Modifier.fillMaxWidth().testTag("link-url").focusRequester(focus),
                singleLine = true, label = { Text("Web address") }, placeholder = { Text("example.com/post") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done, autoCorrectEnabled = false),
                keyboardActions = KeyboardActions(onDone = { add() }), isError = address.isNotBlank() && url == null)
            LaunchedEffect(focus) { focus.requestFocus() }
            if (address.isNotBlank() && url == null)
                Text("Use an HTTP or HTTPS address without a username or password.", style = MaterialTheme.typography.bodySmall)
            if (url != null && url != address) Text(url, style = MaterialTheme.typography.bodySmall)
        }
    }, confirmButton = {
        TextButton(::add, enabled = url != null, modifier = Modifier.testTag("link-attach")) { Text("Attach") }
    }, dismissButton = { TextButton(dismiss) { Text("Cancel") } })
}

@Composable internal fun LinkTray(model: HqModel, draft: Draft, locked: Boolean) {
    var preview by remember { mutableStateOf<String?>(null) }
    fun remove(url: String) {
        val current = model.draft()
        if (!locked && current == draft) model.edit(current.editing().copy(links = current.links - url))
        preview = null
    }
    LazyRow(Modifier.fillMaxWidth().testTag("draft-links"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        itemsIndexed(draft.links, key = { _, url -> url }) { index, url ->
            val label = url.substringAfter("://")
            Surface(color = well, shape = MaterialTheme.shapes.large, modifier = Modifier.padding(bottom = 6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { preview = url }, modifier = Modifier.testTag("draft-link-$index").widthIn(max = 234.dp)) {
                        Icon(Icons.Rounded.Link, null)
                        Spacer(Modifier.width(6.dp))
                        Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton({ remove(url) }, enabled = !locked, modifier = Modifier.testTag("remove-link-$index")) {
                        Icon(Icons.Rounded.Close, "Remove link " + label.take(80))
                    }
                }
            }
        }
    }
    preview?.takeIf { it in draft.links }?.let { url ->
        AlertDialog(onDismissRequest = { preview = null }, title = { Text("Attached link") }, text = {
            SelectionContainer { Text(url, Modifier.verticalScroll(rememberScrollState())) }
        }, confirmButton = { TextButton({ preview = null }) { Text("Done") } },
            dismissButton = { TextButton({ remove(url) }, enabled = !locked) { Text("Remove") } })
    }
}
