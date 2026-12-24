package com.hqbot.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.hqbot.android.profilebackup.ProfileBackupPage

internal const val BOT_BACKUP = "bot-backup"

@Composable
internal fun BotBackup(model: HqModel) {
    val api = remember { model.api }
    if (api == null || model.engine == Engine.OPENCLAW) {
        EmptyState("Bot settings unavailable", "Reconnect to your Hermes Bot to continue.", "Back", model::back)
        return
    }
    ProfileBackupPage(api, isCurrent = {
        model.nav.page == BOT_BACKUP && !model.switching && model.api === api &&
            model.bot?.key == api.profile && model.currentGateway(api)
    }, onClose = model::back)
}
