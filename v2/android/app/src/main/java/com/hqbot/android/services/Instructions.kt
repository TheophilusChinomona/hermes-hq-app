package com.hqbot.android.services

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*

internal const val MAX_INSTRUCTIONS = 1_000_000
internal class InstructionsText(
    val content: String, val exists: Boolean, val revision: String, val editable: Boolean, val redacted: Boolean,
) {
    val fingerprint by lazy { instructionFingerprint(this) }
    fun same(other: InstructionsText) = content == other.content && exists == other.exists && revision == other.revision &&
        editable == other.editable && redacted == other.redacted
}
internal fun instructionsFrom(answer: org.json.JSONObject): InstructionsText {
    insist(answer.opt("content") is String || answer.opt("exists") == false, "This gateway didn’t return an instructions document.")
    val raw = answer.raw("content")
    insist(raw.length <= MAX_INSTRUCTIONS && !raw.contains('\u0000'), "Open these instructions on the gateway to edit this file.")
    val safe = masked(raw)
    val redacted = safe != raw || answer.flag("redacted")
    return InstructionsText(safe, answer.flag("exists", raw.isNotEmpty()), answer.id("revision").ifEmpty { answer.id("version") },
        answer.editable() && !redacted, redacted)
}
internal fun ServiceGateway.soulPath() = "/api/profiles/${segment(profile)}/soul"
internal suspend fun ServiceGateway.instructions() = instructionsFrom(request(soulPath()))
internal suspend fun ServiceGateway.replaceInstructions(before: InstructionsText, value: String): InstructionsText {
    insist(writable, "This connection is read-only.")
    insist(before.editable && value != before.content && value.length <= MAX_INSTRUCTIONS &&
        !value.contains('\u0000') && masked(value) == value, "Keep keys and passwords out of the instructions.")
    val fresh = instructions()
    insist(before.same(fresh), "The instructions changed elsewhere. Check the gateway copy before saving.")
    // Hermes accepts only content on this route. Keep the fresh comparison
    // immediately before the write and verify the saved text on the next read.
    insist(writable, "This connection is read-only.")
    request(soulPath(), "PUT", obj("content" to value)).accepted()
    val saved = instructions()
    insist(saved.content == value && !saved.redacted && (value.isEmpty() || saved.exists),
        "Couldn’t verify the new instructions. Check the gateway copy before retrying.")
    return saved
}

@Composable
internal fun Instructions(ui: ServiceUi) {
    val slot = remember(ui) { ui.instructionBook.entry(ui.bot) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(slot, attempt) { slot.load() }
    val data = readService(ui) { instructions() }
    var edit by remember { mutableStateOf<InstructionDraft?>(null) }
    var preview by remember { mutableStateOf(false) }
    val base = data.value
    val draft = edit
    val text = draft?.text ?: base?.content.orEmpty()
    val privateText = remember(text) { !instructionTextAllowed(text) }
    val dirty = base != null && draft != null && text != base.content
    val offered = slot.copy?.takeIf { draft == null && base != null && (base.redacted || it.text != base.content) }

    fun change(next: InstructionDraft?) {
        edit = next
        slot.keep(next?.takeIf { instructionTextAllowed(it.text) })
    }

    // A previous PUT may have succeeded just before the editor was interrupted.
    LaunchedEffect(base, slot.ready) {
        if (base != null && slot.ready && !base.redacted && !data.loading && data.error.isEmpty() &&
            slot.copy?.text == base.content && (edit == null || edit?.text == base.content)) change(null)
    }
    ProtectEdits(ui, dirty && (privateText || slot.writeFailed)) { change(null) }
    ServiceList(ui, refresh = !dirty) {
        feedback(data, "Reading instructions…")
        if (slot.readFailed) section("Local draft unavailable") {
            Hint("Couldn’t read your draft. Editing is paused to keep it safe.", true)
            ServiceRow("Try reading draft again", icon = Icons.Outlined.Refresh) { attempt++ }
        }
        if (slot.writeFailed) section("Local storage unavailable") {
            Hint(if (slot.copy == null) "Couldn’t remove a previous recovery copy." else
                "Your latest edits are only in memory. Keep this page open until you can save them.", true)
            ServiceRow("Retry local update", icon = Icons.Outlined.Refresh) { slot.keep(slot.copy) }
        }
        if (base == null) return@ServiceList
        val readable = !data.loading && data.error.isEmpty()
        val canEdit = ui.gateway.writable && base.editable && !base.redacted && readable && slot.ready
        if (offered != null) section("Unsaved instructions for @${ui.bot}") {
            Hint(if (offered.conflicts(base)) "The gateway copy has changed since you started this draft. Restore to compare both versions."
                else "This device has a draft. Restoring it leaves the gateway copy unchanged.")
            Action("Restore draft", enabled = readable && !ui.busy) {
                edit = offered
                preview = false
            }
            ServiceRow("Discard draft", icon = Icons.Outlined.Restore, danger = true) {
                ui.confirm("Discard this draft?", "Delete the unsaved changes for @${ui.bot} on this device.", "Discard", true) {
                    change(null)
                }
            }
        }
        section("Instructions for @${ui.bot}") {
            Hint("Hermes reads these instructions when a new conversation starts. Changes apply across devices.")
            if (!ui.gateway.writable) Hint("This connection is read-only.")
            if (base.redacted) Hint("Private text was hidden. Edit the original on the gateway to preserve it.", true)
            else if (!base.editable) Hint("This file is managed on the gateway.")
            if (canEdit && offered == null)
                SwitchRow("Read only", preview, "View the complete text without opening the keyboard.") { preview = it }
            if (preview || !canEdit || offered != null) {
                SelectionContainer { Hint(if (privateText) "Remove private text to preview this draft." else text.ifEmpty { "No instructions yet." }) }
            } else {
                Field("Instructions", text, lines = 10, limit = MAX_INSTRUCTIONS, enabled = !ui.busy && ui.review == null,
                    hint = details("${text.length} characters", if (dirty) "Unsaved on this device" else if (base.exists) "Saved" else "New document")) {
                    if (!ui.busy && ui.review == null) {
                        change(if (it == base.content) null else InstructionDraft(draft?.original ?: base.fingerprint, it))
                    }
                }
                if (privateText) Hint("Remove passwords, signed links and keys before saving. This draft won’t be kept.", true)
            }
        }
        if (draft == null || !dirty) return@ServiceList
        val conflict = draft.conflicts(base)
        if (conflict) section("Latest gateway copy") {
            Hint("The gateway changed. Compare both versions before choosing a new starting point.", true)
            SelectionContainer { Hint(base.content.ifEmpty { "Empty document" }) }
            if (canEdit) ServiceRow("Continue with my draft", "Review your edits against this version before saving.", Icons.Outlined.Edit) {
                ui.confirm("Keep your draft?", "Use the displayed gateway copy as the new starting point. Your text stays here until you explicitly save it.", "Keep draft") {
                    insist(ui.gateway.instructions().same(base), CHANGED)
                    change(InstructionDraft(base.fingerprint, text))
                    preview = false
                }
            }
        }
        section("Unsaved changes") {
            if (!privateText && !slot.writeFailed) Hint(when {
                slot.writing -> "Keeping a recovery copy…"
                ui.demo -> "You can restore this draft during this demo."
                else -> "Saved privately on this device. You can restore the draft when you return."
            })
            val blank = text.isBlank()
            Action(if (blank) "Review clearing instructions" else "Review and save",
                enabled = canEdit && !privateText && !conflict && !ui.busy, danger = blank) {
                val verb = if (blank) "Clear" else "Save"
                ui.confirm("$verb instructions for @${ui.bot}?", if (blank) "Replace the saved instructions with an empty document."
                    else "Replace ${base.content.length} characters with ${text.length} characters on the gateway. New conversations will use this version.", verb, blank) {
                    insist(draft === edit && draft.canSave(base), CHANGED)
                    val saved = ui.gateway.replaceInstructions(base, text)
                    data.value = saved
                    change(null)
                    ui.done("Instructions saved.", refresh = false)
                }
            }
            ServiceRow("Check gateway copy", "Keep this draft while checking for changes.", Icons.Outlined.CompareArrows) {
                ui.runTask("Checking for changes…") {
                    val latest = ui.gateway.instructions()
                    data.value = latest
                    when {
                        !latest.redacted && latest.content == text -> {
                            change(null)
                            ui.notify("The gateway already has these instructions.")
                        }
                        draft.conflicts(latest) -> ui.notify("The gateway copy changed. Review both versions.", true)
                        else -> ui.notify("The gateway still has the version you started with.")
                    }
                }
            }
            ServiceRow("Discard draft", icon = Icons.Outlined.Restore, danger = true) {
                ui.confirm("Discard this draft?", "Reload the saved instructions for @${ui.bot}.", "Discard", true) {
                    val latest = ui.gateway.instructions()
                    data.value = latest
                    change(null)
                    ui.done("Loaded the gateway copy.", refresh = false)
                }
            }
        }
    }
}
