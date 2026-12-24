package com.hqbot.android

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.launch
import java.io.File

internal class PickerTarget(val account: String, val conversation: String, val kind: String, val camera: File? = null, val draftId: String? = null)
internal class AttachmentActions(val files: () -> Unit, val photos: () -> Unit, val camera: () -> Unit, val dictate: () -> Unit)

@Composable internal fun rememberAttachmentActions(m: HqModel): AttachmentActions {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val owner = m.account?.key
    val chat = m.selected?.key
    fun valid() = m.account?.key == owner && m.selected?.key == chat
    fun launch(kind: String, camera: File? = null, open: () -> Unit) {
        if (owner == null || chat == null || !valid() || m.pendingPicker != null) { camera?.delete(); return }
        m.pendingPicker = PickerTarget(owner, chat, kind, camera, m.drafts[chat]?.input)
        try { open() }
        catch (e: Exception) { m.discardPicker(); throw e }
    }
    fun receive(kind: String): PickerTarget? {
        val target = m.pendingPicker?.takeIf { it.kind == kind } ?: return null
        m.pendingPicker = null
        if (owner == target.account && chat == target.conversation && valid() &&
            (kind != "camera" || (target.draftId == m.drafts[target.conversation]?.input &&
                m.sending[target.conversation] != true && !m.draft().uncertain))) return target
        target.camera?.delete()
        m.notice = "The chat changed. Choose the attachment or dictate again."
        return null
    }
    fun pick(kind: String, uris: List<android.net.Uri>) {
        if (receive(kind) == null || uris.isEmpty()) return
        scope.launch {
            try {
                val data = pickSources(context.applicationContext, uris)
                if (valid()) m.attachSources(data)
            } catch (e: Exception) { m.warn(if (e is GatewayError) e else GatewayError("Couldn’t open the selected files.")) }
        }
    }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { pick("files", it) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(CHAT_FILE_COUNT)) { pick("photos", it) }
    val picture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val file = receive("camera")?.camera ?: return@rememberLauncherForActivityResult
        val task = if (ok) m.attachSources(listOf(AttachmentSource("Photo.jpg", "image/jpeg", imported = true) {
            file.inputStream()
        })) else null
        if (task == null) file.delete() else task.invokeOnCompletion { file.delete() }
    }
    val cameraTarget = m.pendingPicker?.takeIf { it.kind == "viewfinder" }
    if (cameraTarget != null) key(cameraTarget) {
        val demo = m.engine == Engine.DEMO
        fun attached() = m.pendingPicker === cameraTarget && cameraTarget.account == owner &&
            cameraTarget.conversation == chat && valid() && m.nav.page == "conversation" &&
            !m.switching && !m.changing && cameraTarget.draftId == m.drafts[cameraTarget.conversation]?.input &&
            m.sending[cameraTarget.conversation] != true && !m.draft().uncertain &&
            m.activeQuestion == null && m.activeMemo == null
        fun close() { if (m.pendingPicker === cameraTarget) m.discardPicker() }
        DisposableEffect(cameraTarget) { onDispose { close() } }
        if (!attached()) SideEffect { close() } else com.hqbot.android.camera.CameraSheet(
            demo = demo,
            initialFlash = if (m.prefs.optBoolean("rememberFlash")) m.prefs.text("cameraFlash") else "auto",
            onFlash = { value ->
                if (attached() && m.prefs.optBoolean("rememberFlash") && value in setOf("auto", "on", "off"))
                    m.set("cameraFlash", value)
            },
            isCurrent = ::attached,
            onAttach = { bytes ->
                if (!attached() || !m.inForeground || m.draft().files.size >= CHAT_FILE_COUNT) {
                    bytes.fill(0)
                    false
                } else {
                    val job = m.attachSources(listOf(AttachmentSource("Photo.jpg", "image/jpeg", imported = true) {
                        bytes.inputStream()
                    }))
                    if (job != null) job.invokeOnCompletion { bytes.fill(0) } else bytes.fill(0)
                    job != null
                }
            },
            onClose = ::close,
            onSystemCamera = {
                val ready = !demo && attached() && m.inForeground &&
                    ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                close()
                if (ready) try {
                    val dir = File(context.cacheDir, "exports").apply { mkdirs() }
                    val file = File.createTempFile("camera-", ".jpg", dir)
                    launch("camera", file) { picture.launch(FileProvider.getUriForFile(context, context.packageName + ".files", file)) }
                } catch (_: Exception) { m.notice = "This device can’t open a camera. Choose a photo instead." }
            }
        )
    }
    val target = m.pendingPicker?.takeIf { it.kind == "dictate" }
    if (target != null) key(target) {
        fun attached() = m.pendingPicker === target && target.account == owner && target.conversation == chat &&
            valid() && m.nav.page == "conversation" && !m.switching && !m.changing
        fun close() { if (m.pendingPicker === target) m.discardPicker() }
        DisposableEffect(target) { onDispose { close() } }
        if (!attached()) SideEffect { close() } else {
            val demo = m.engine == Engine.DEMO
            com.hqbot.android.dictation.DictationSheet(
                api = m.voiceGateway(),
                demo = demo,
                initial = com.hqbot.android.dictation.DictationPreferences(m.prefs.optBoolean("liveWords", demo)).encode(),
                onPreference = {
                    if (attached()) m.set("liveWords", com.hqbot.android.dictation.DictationPreferences.read(it).liveWords)
                },
                onInsert = { words ->
                    val draft = m.draft().withDictation(words)
                    if (draft == null || chat == null || !attached() || !m.inForeground ||
                        m.sending[chat] == true || m.activeQuestion != null || m.activeMemo != null) false
                    else { m.edit(draft); true }
                },
                onClose = { close() }
            )
        }
    }
    return AttachmentActions(
        files = { try { launch("files") { files.launch(arrayOf("*/*")) } } catch (_: Exception) { m.notice = "No file picker is available." } },
        photos = { try { launch("photos") { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) } }
            catch (_: Exception) {
                try { launch("files") { files.launch(arrayOf("image/*")) } }
                catch (_: Exception) { m.notice = "No photo picker is available." }
            } },
        camera = {
            if (m.draft().files.size >= CHAT_FILE_COUNT) m.notice = "Choose up to 16 files at a time."
            else if (chat != null && m.inForeground && m.nav.page == "conversation" && !m.switching && !m.changing &&
                m.activeQuestion == null && m.activeMemo == null && m.sending[chat] != true && !m.draft().uncertain)
                launch("viewfinder") { }
            else m.notice = "Check the current draft before taking a photo."
        },
        dictate = {
            if (chat != null && m.nav.page == "conversation" && !m.switching && !m.changing &&
                m.activeQuestion == null && m.activeMemo == null && m.sending[chat] != true && !m.draft().uncertain) {
                launch("dictate") { }
            } else m.notice = "Check the current draft before dictating."
        }
    )
}

internal fun Draft.withDictation(words: String): Draft? {
    if (uncertain || words.isBlank()) return null
    val space = if (text.isEmpty() || text.last().isWhitespace()) "" else " "
    return copy(text = text + space + words.trim())
}

@Composable internal fun VoiceSheet(
    m: HqModel, hold: com.hqbot.android.memorecorder.MemoHold? = null, close: () -> Unit,
) {
    val account = m.account?.key ?: return
    val thread = m.selected?.key ?: return
    val session = remember(account, thread) { MemoSession(account, thread) {} }
    var started by remember(session) { mutableStateOf(false) }
    DisposableEffect(session) {
        m.beginMemo(session)
        started = true
        onDispose { m.endMemo(session) }
    }
    if (!started) return
    // Focus loss pauses audio. Returning from the microphone permission sheet or
    // canceling Switch gateway must leave this exact take available for review.
    fun owns() = !session.released && m.activeMemo === session && m.account?.key == account &&
        m.selected?.key == thread && m.nav.page == "conversation" && !m.switching &&
        (hold == null || (!m.readOnly && m.selected?.supportsVoice(m.bot) == true))
    if (!owns()) {
        LaunchedEffect(session) { close() }
        return
    }
    key(session) {
        com.hqbot.android.memorecorder.MemoDialog(
            demo = m.engine == Engine.DEMO, current = ::owns,
            onAccept = { data, mime ->
                if (!m.ownsMemo(session) || m.activeQuestion != null || m.sending[thread] == true) false
                else m.addMemo(session, data, mime)
            },
            onClose = { if (m.activeMemo === session) close() },
            hold = hold,
        )
    }
}
