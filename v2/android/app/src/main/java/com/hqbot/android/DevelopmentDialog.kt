package com.hqbot.android

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.hqbot.android.devpreview.DevelopmentPreview
import com.hqbot.android.devpreview.PreviewFile
import com.hqbot.android.devpreview.PreviewSource
import java.io.IOException

/** The preview owns no saved state, normal browser cookies, history or channel after dismissal. */
@Composable
internal fun DevelopmentDialog(
    model: HqModel, account: String, chat: String, gateway: MobileGateway?, tunnel: SshTunnel?,
    demo: Boolean, close: () -> Unit
) {
    fun current() = model.inForeground && model.account?.key == account && model.api === gateway &&
        model.nav.page == "browser" && (model.selected?.key ?: "workspace") == chat &&
        !model.switching && !model.credentialsForm &&
        (if (demo) model.engine == Engine.DEMO else tunnel != null && model.previewSession() === tunnel)
    Dialog(onDismissRequest = close, properties = DialogProperties(
        usePlatformDefaultWidth = false, dismissOnClickOutside = false, decorFitsSystemWindows = false,
        securePolicy = if (demo) SecureFlagPolicy.Inherit else SecureFlagPolicy.SecureOn
    )) {
        Surface(Modifier.fillMaxSize()) {
            Surface(Modifier.safeDrawingPadding()) {
                DevelopmentPreview(demo, tunnel != null, open = { port ->
                    if (tunnel == null || !current()) throw IOException("This connection ended.")
                    val reader = tunnel.development(port)
                    object : PreviewSource {
                        override fun get(pathAndQuery: String): PreviewFile? {
                            if (!current()) return null
                            val file = reader.get(pathAndQuery) ?: return null
                            return if (current()) PreviewFile(file.mime, file.bytes) else null
                        }
                        override fun close() = reader.close()
                    }
                }, current = ::current, onClose = close)
            }
        }
    }
}
