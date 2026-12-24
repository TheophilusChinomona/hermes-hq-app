package com.hqbot.android

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.hqbot.android.quota.QuotaButton
import com.hqbot.android.quota.QuotaState
import com.hqbot.android.quota.rememberQuotaState

internal const val USAGE_LISTS = "usageOnBotsAndSessions"
internal const val USAGE_LABEL = "Usage on Bots & Sessions"
private val LocalQuota = staticCompositionLocalOf<QuotaState?> { null }

/** Share one meter across tabs. The reader performs work only while an eligible header is visible. */
@Composable
internal fun WithUsage(m: HqModel, content: @Composable () -> Unit) {
    if (m.origin != null) {
        content()
        return
    }
    val api = m.api?.takeIf { m.online && it.accountId == m.account?.key }
    val claw = m.engine == Engine.OPENCLAW
    val session = m.chat?.takeIf { it.thread.profile == api?.profile }
    val provider = session?.model?.provider?.takeIf(String::isNotBlank)
        ?: m.bots.singleOrNull { it.key == api?.profile }?.provider.orEmpty()
    val sessionId = session?.thread?.sid?.ifBlank { session.runtime }.orEmpty()
    val quota = rememberQuotaState(api, claw, provider, sessionId) {
        api != null && m.inForeground && !m.switching && m.api === api && m.currentGateway(api) &&
            (!claw || (api as? ClawGateway)?.can("usage.status") == true)
    }
    CompositionLocalProvider(LocalQuota provides quota) { content() }
}

@Composable
internal fun HeaderUsage(m: HqModel, place: String, controls: Int) {
    if (m.nav.page != place || m.usageOnLists != (place != "more") ||
        m.engine == Engine.OPENCLAW && m.online && (m.api as? ClawGateway)?.can("usage.status") != true) return
    val state = LocalQuota.current ?: return
    val width = LocalConfiguration.current.screenWidthDp
    val font = LocalDensity.current.fontScale
    val title = if (place == "sessions") 115 else 85
    val room = width - 48 * controls - 44 - title * font - if (m.nav.stack.isEmpty()) 0 else 48
    val slots = when {
        room >= 100 -> 3
        room >= 76 -> 2
        else -> 1
    }
    QuotaButton(state, slots, contrast = m.prefs.optBoolean("contrast"))
    Spacer(Modifier.width(8.dp))
}
