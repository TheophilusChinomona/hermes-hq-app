package com.hqbot.android.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.livetiles.LiveTileAccess
import com.hqbot.android.livetiles.LiveTilePin
import com.hqbot.android.livetiles.LiveTileSession
import com.hqbot.android.livetiles.LiveTileVersions
import com.hqbot.android.livetiles.ReviewedTileRequest
import com.hqbot.android.livetiles.rememberLiveTileSession

internal class TileHost(
    val gateway: String,
    val current: (LiveTilePin) -> Boolean,
    val busy: (LiveTilePin) -> Boolean,
    val canPrepareMail: (LiveTilePin) -> Boolean,
    val mailDraft: (LiveTilePin, TileEmail, TileDocument) -> Boolean,
    val draft: (LiveTileAccess.Approved, ReviewedTileRequest) -> Boolean
)

internal val LocalTileHost = staticCompositionLocalOf<TileHost?> { null }

internal fun TilePin.liveIdentity(account: String) =
    LiveTilePin(account, profile, session, id, value, pinnedAt, version)

internal fun TileWorkspace.access(
    environment: TileHost?, pin: TilePin, state: PreviewState,
    forPreview: Boolean = false, versions: Boolean = false
): LiveTileAccess {
    val board = load.result ?: return LiveTileAccess.Unavailable
    if (!pin.isDocument || pin.kind != "file") return LiveTileAccess.Attachment
    val identity = pin.liveIdentity(host.client.account)
    if (environment == null || !environment.current(identity) || !identity.valid() ||
        !state.approved || editing || host.busy || load.loading || load.failure != null ||
        !board.available(pin) || board.pins.singleOrNull { it.id == pin.id }?.source != pin.source ||
        state.pin.source != pin.source) return LiveTileAccess.Unavailable
    if (!forPreview && !versions && (state.reading == null || state.error != null || state.loading ||
        state.refresh != state.handledRefresh)) return LiveTileAccess.Unavailable
    return LiveTileAccess.Approved(identity, pin.name, environment.gateway, board.readOnly, environment.busy(identity))
}

@Composable
internal fun TileWorkspace.liveSession(pin: TilePin, state: PreviewState, versions: Boolean = false): LiveTileSession? {
    val environment = LocalTileHost.current
    fun current() = access(environment, pin, state, versions = versions)
    return rememberLiveTileSession(host.client.api, current(), ::current)
}

internal fun TileWorkspace.showVersions(pin: TilePin, state: PreviewState) {
    if (!state.approved || state.error != null || !pin.liveIdentity(host.client.account).valid()) {
        host.versionHistory(pin)
        return
    }
    host.push("Versions") {
        val session = liveSession(pin, state, versions = true)
        fun invalidate(identity: LiveTilePin) {
            if (identity == pin.liveIdentity(host.client.account)) {
                state.reading = null
                state.retry()
            }
        }
        fun checked(identity: LiveTilePin, version: Int) {
            if (identity == pin.liveIdentity(host.client.account)) host.verifiedVersions[pin.source] = version
        }
        LiveTileVersions(session,
            onChecked = ::checked,
            onChanged = { identity, version, _ ->
                checked(identity, version)
                invalidate(identity)
            },
            onUncertain = { identity ->
                checked(identity, -1)
                invalidate(identity)
            },
            panelKeys = { back, reload ->
                GuardEdits(host, { false }, back)
                LibraryKeys(host, reload = reload)
            })
    }
}

/** A compact, noninteractive face. Never capture editing controls, chat or the app window. */
@Composable
internal fun SnapshotFace(pin: TilePin, reading: TileReading, blocks: List<AnnotatedString>?) {
    val first = reading.document?.cards?.firstOrNull()
    if (first != null) DashboardSection(first, full = false, modifier = Modifier.fillMaxWidth())
    else Column(Modifier.fillMaxWidth().padding(4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(pin.name, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(blocks.orEmpty().take(6).joinToString("\n") { it.text }, maxLines = 8, overflow = TextOverflow.Ellipsis)
    }
}
