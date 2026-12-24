package com.hqbot.android

import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.*
import com.hqbot.android.profiles.ProfileManager
import kotlinx.coroutines.CancellationException

@Composable internal fun ProfileHost(m: HqModel) {
    val api = m.api
    if (api == null || m.engine == Engine.OPENCLAW || !m.currentGateway(api)) {
        EmptyState("Bot profiles unavailable", "Reconnect to your Hermes gateway to manage profiles.", "Back", m::back)
        return
    }
    key(api) {
        var stored by remember { mutableStateOf<Set<String>?>(null) }
        var lockedProfiles by remember { mutableStateOf(emptySet<String>()) }
        var failed by remember { mutableStateOf(false) }
        LaunchedEffect(api) {
            try {
                val book = checkNotNull(m.instructionBook?.takeIf { it.account == api.accountId })
                lockedProfiles = book.protectedProfiles() + m.linkedDraftProfiles(api.accountId)
                stored = m.storedDraftKeys(api.accountId)
            }
            catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { failed = true }
        }
        val saved = stored
        when {
            failed -> EmptyState("Couldn’t check saved drafts", "To protect work on this device, profile changes are paused.", "Back", m::back)
            saved == null -> LinearProgressIndicator()
            else -> {
                val fixture = remember(api) { if (api.demo) m.bindSampleProfiles() else null }
                ProfileManager(api, m.protectedProfiles(saved) + lockedProfiles, { if (m.api === api) m.refresh() }, m::back,
                    onDemoChange = { if (m.api === api) m.applyDemoProfile(it) }, demoState = fixture,
                    duplicateProfile = m.profileAction?.takeUnless { it.deleting }?.target,
                    deleteProfile = m.profileAction?.takeIf { it.deleting }?.target,
                    onIdentityChanged = { old, new -> if (m.api === api) m.identityChanged(old, new) })
            }
        }
    }
}
