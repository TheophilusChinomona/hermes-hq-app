package com.hqbot.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

class MainActivity : ComponentActivity() {
    private val model: HqModel by viewModels()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        BrowserProfiles.cleanup(applicationContext)
        setContent {
            com.hqbot.android.support.ObserveSlowFrames(window, model.diagnosticLog)
            HqTheme(model.prefs, model.engine) { WithArtwork { Home(model) } }
        }
        if (savedInstanceState == null) accept(intent)
    }

    override fun onProvideKeyboardShortcuts(data: MutableList<android.view.KeyboardShortcutGroup>,
        menu: android.view.Menu?, deviceId: Int) {
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
        if (model.account != null && !model.credentialsForm) data.add((model.linked.child ?: model).keyShortcuts())
    }

    override fun onKeyShortcut(keyCode: Int, event: android.view.KeyEvent): Boolean =
        (model.linked.child ?: model).globalKeyboard(event) { onBackPressedDispatcher.onBackPressed() } || super.onKeyShortcut(keyCode, event)

    override fun onStart() { super.onStart(); model.foreground(true) }
    override fun onStop() { model.foreground(false); super.onStop() }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        accept(intent)
    }

    private fun accept(intent: Intent) {
        if (intent.action in setOf(ACTION_REVIEW, ACTION_START)) {
            val data = intent.data ?: return
            if (data.scheme != "hq-local" || data.pathSegments.size != 1) return
            val value = data.lastPathSegment ?: return
            if (intent.action == ACTION_REVIEW && data.host == "live") model.entry = "live/$value"
            if (intent.action == ACTION_REVIEW && data.host == "review") model.entry = "alert/$value"
            if (intent.action == ACTION_START && data.host == "widget" && value.length <= 129 &&
                data.query == null && data.fragment == null) model.entry = "widget/$value"
            if (intent.action == ACTION_START && data.toString() == "hq-local://favorite/$value" &&
                FavoriteLauncher.valid(value)) model.entry = "favorite/$value"
            if (intent.action == ACTION_START && data.toString() == "hq-local://work/$value" &&
                WorkShortcut.wellFormed(value)) model.entry = "work/$value"
            if (intent.action == ACTION_START && data.toString() == "hq-local://open/$value" && value in entryRoutes)
                model.entry = value
            return
        }
        if (intent.action !in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) return
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) model.receiveShare(intent)
    }
}

internal suspend fun readPicks(context: Context, uris: List<Uri>): List<FileContent> = withContext(Dispatchers.IO) {
    if (uris.size > 8) throw GatewayError("Select up to eight files.")
    val resolver = context.contentResolver
    var remaining = HqModel.MAX_SELECTION
    uris.distinct().map { uri ->
        if (uri.scheme != "content" || uri.authority.isNullOrEmpty() || uri.authority == context.packageName + ".files")
            throw GatewayError("Choose a file from the Android file picker.")
        val mime = resolver.getType(uri)?.takeIf { it.matches(Regex("[a-zA-Z0-9+_.-]+/[a-zA-Z0-9+_.-]+")) }
            ?: "application/octet-stream"
        val rawName = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }.orEmpty()
        val name = sanitizePickName(rawName)
        val data = resolver.openInputStream(uri)?.use { input ->
            val bytes = ByteArrayOutputStream()
            val buf = ByteArray(32 * 1024)
            while (true) {
                val count = input.read(buf)
                if (count <= 0) break
                remaining -= count
                if (remaining < 0) throw GatewayError("Choose up to 10 MB of files at once.")
                bytes.write(buf, 0, count)
            }
            bytes.toByteArray()
        } ?: throw GatewayError("Couldn’t read the file.")
        FileContent(Picked(id(), name, mime, data.size), data)
    }
}

internal fun sanitizePickName(raw: String): String {
    val cleaned = raw.substringAfterLast('/').substringAfterLast('\\')
        .replace('?', '_').replace('#', '_')
        .filterNot { it.isISOControl() || it == '"' || it == '\'' || it == '\u0060' }
        .trim()
    return com.hqbot.android.claw.ClawText.filename(cleaned.take(180)).ifBlank { "Attachment" }
}
