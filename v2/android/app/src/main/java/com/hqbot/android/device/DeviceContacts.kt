package com.hqbot.android.device

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.CancellationSignal
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.Data
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AlternateEmail
import androidx.compose.material.icons.outlined.ContactPage
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

private const val PICKER_UNAVAILABLE = "No compatible contact picker opened. Check your Contacts app and try again."
private const val CONTACT_UNREADABLE = "HQ couldn’t read that single detail. Choose another entry or try again."

@Composable
internal fun ContactTool(demo: Boolean, onBack: () -> Unit, onDraft: (String) -> Unit) {
    var includeName by remember { mutableStateOf(false) }
    var detail by remember { mutableStateOf<ContactDetail?>(null) }
    val preview = detail
    when {
        preview != null -> DeviceReview(preview, demo, onEdit = { detail = null }, onDraft = onDraft)
        demo -> DemoPicker(includeName, { includeName = it }, onBack) { detail = it }
        else -> AndroidPicker(includeName, { includeName = it }, onBack) { detail = it }
    }
}

@Composable
private fun FieldPicker(
    demo: Boolean,
    includeName: Boolean,
    onName: (Boolean) -> Unit,
    problem: String?,
    onBack: () -> Unit,
    pick: (ContactField) -> Unit,
) {
    DeviceFrame("Contact details", demo, "Back to personal tools", onBack) {
        DeviceHint("Choose one detail in Contacts. HQ won’t read the rest of your address book.")
        if (problem != null) DeviceProblem(problem)
        DeviceGroup {
            DeviceToggle("Include name", "Also read and preview the name on the selected entry.", includeName, onName)
        }
        DeviceGroup {
            DeviceRow("Choose phone number", "", Icons.Outlined.Phone) { pick(ContactField.PHONE) }
            DeviceDivider()
            DeviceRow("Choose email address", "", Icons.Outlined.AlternateEmail) { pick(ContactField.EMAIL) }
        }
    }
}

@Composable
private fun DemoPicker(
    includeName: Boolean,
    onName: (Boolean) -> Unit,
    onBack: () -> Unit,
    onSelected: (ContactDetail) -> Unit,
) {
    var choosing by remember { mutableStateOf<ContactField?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    val field = choosing
    if (field == null) {
        FieldPicker(true, includeName, onName, problem, onBack) {
            problem = null
            choosing = it
        }
    } else {
        DeviceFrame(field.label, true, "Back to contact details", { choosing = null }) {
            DeviceHint("Select a fictional entry to preview.")
            DeviceGroup {
                DeviceSamples.people.forEachIndexed { index, person ->
                    if (index > 0) DeviceDivider()
                    DeviceRow(person.name, person.value(field), Icons.Outlined.ContactPage) {
                        val name = if (includeName) person.name else null
                        val result = ContactDetail.selected(field, person.value(field), name)
                        if (result != null) onSelected(result) else problem = CONTACT_UNREADABLE
                        choosing = null
                    }
                }
            }
            DeviceButton("Simulate unavailable picker") {
                problem = "The demo picker was unavailable. Choose a phone number or email address to try again."
                choosing = null
            }
            DeviceButton("Cancel") { choosing = null }
        }
    }
}

private class ContactRequest(val field: ContactField, val includeName: Boolean)
private class PickedRow(val request: ContactRequest, val uri: Uri)

@Composable
private fun AndroidPicker(
    includeName: Boolean,
    onName: (Boolean) -> Unit,
    onBack: () -> Unit,
    onSelected: (ContactDetail) -> Unit,
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<ContactRequest?>(null) }
    var selected by remember { mutableStateOf<PickedRow?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val request = pending
        pending = null
        if (request != null && result.resultCode == Activity.RESULT_OK) {
            val uri = result.data?.data
            if (uri != null && request.field.accepts(uri.toString())) {
                selected = PickedRow(request, uri)
            } else {
                problem = CONTACT_UNREADABLE
            }
        }
    }

    // Activity results may arrive before ON_RESUME. Read that one row only once we're visible.
    val row = selected
    LifecycleResumeEffect(row) {
        val read = row?.let {
            scope.launch {
                val result = try {
                    withTimeoutOrNull(8_000L) { readSelectedRow(context.contentResolver, it) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    null
                }
                if (selected === it) {
                    selected = null
                    if (result == null) problem = CONTACT_UNREADABLE else onSelected(result)
                }
            }
        }
        onPauseOrDispose {
            read?.cancel()
            if (row != null && selected === row) {
                selected = null
                problem = "Contact preview stopped. Choose the detail again when you’re ready."
            }
        }
    }

    if (pending != null || selected != null) {
        DeviceFrame("Contact details", false, "Cancel selection", onBack) {
            DeviceHint(if (pending == null) "Reading the selected detail…" else "Waiting for your selection…")
            DeviceButton("Cancel", onClick = onBack)
        }
    } else {
        FieldPicker(false, includeName, onName, problem, onBack) { field ->
            if (lifecycle.currentState == Lifecycle.State.RESUMED && pending == null && selected == null) {
                problem = null
                pending = ContactRequest(field, includeName)
                val intent = Intent(Intent.ACTION_PICK).apply {
                    type = if (field == ContactField.PHONE) Phone.CONTENT_TYPE else Email.CONTENT_TYPE
                }
                try {
                    picker.launch(intent)
                } catch (_: ActivityNotFoundException) {
                    pending = null
                    problem = PICKER_UNAVAILABLE
                } catch (_: RuntimeException) {
                    pending = null
                    problem = "Android couldn’t open Contacts. Check the picker and try again."
                }
            }
        }
    }
}

private suspend fun readSelectedRow(resolver: ContentResolver, row: PickedRow): ContactDetail? = coroutineScope {
    val request = row.request
    if (!request.field.accepts(row.uri.toString())) return@coroutineScope null
    val mime = if (request.field == ContactField.PHONE) Phone.CONTENT_ITEM_TYPE else Email.CONTENT_ITEM_TYPE
    val projection = if (request.includeName) {
        arrayOf(Data.MIMETYPE, Data.DATA1, Data.DISPLAY_NAME_PRIMARY)
    } else {
        arrayOf(Data.MIMETYPE, Data.DATA1)
    }
    val signal = CancellationSignal()
    val read = async(Dispatchers.IO) {
        resolver.query(row.uri, projection, null, null, null, signal)?.use { cursor ->
            if (!cursor.moveToFirst() || !cursor.isLast) return@use null
            if (cursor.getString(cursor.getColumnIndexOrThrow(Data.MIMETYPE)) != mime) return@use null
            val detail = cursor.getString(cursor.getColumnIndexOrThrow(Data.DATA1))
            val name = if (request.includeName) {
                cursor.getString(cursor.getColumnIndexOrThrow(Data.DISPLAY_NAME_PRIMARY))
            } else null
            ContactDetail.selected(request.field, detail, name)
        }
    }
    try {
        read.await()
    } finally {
        signal.cancel()
    }
}
