package com.hqbot.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.library.fingerprint
import com.hqbot.android.quick.*
import org.json.JSONObject

/** A launcher item is a local pointer, never a message, session id or permission to run an action. */
internal class FavoriteVisit(val link: String)

internal object FavoriteLauncher {
    private val shape = Regex("[0-9a-f]{64}")
    private val saltShape = Regex("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
    fun valid(link: String) = shape.matches(link)

    fun link(account: String, salt: String, tile: QuickTile): String? {
        if (account.isBlank() || !saltShape.matches(salt) || !tile.supported || tile.section ||
            tile.id.isBlank() || tile.id.length > 256 || tile.id.any { it.isISOControl() } ||
            tile["gatewayId"].let { it.isNotEmpty() && it != account }) return null
        // A rename, page move or layout change is fine. A retargeted shortcut must be pinned again.
        return fingerprint("favorite-v1", account, salt, tile.id, tile.kind, tile.bot, tile.target(),
            tile["page"], tile["url"], tile["folderPath"], tile["projectId"], tile["promptId"])
    }

    fun resolve(token: String, prefs: JSONObject, scope: QuickScope, board: QuickBoard): QuickTile? {
        if (!valid(token) || board.locked) return null
        val salt = prefs.text(WORK_SALT)
        val tile = board.tiles.singleOrNull { link(scope.account, salt, it) == token } ?: return null
        // readBoard can recover a damaged layout for editing. Never guess between duplicate records at launch.
        val original = prefs.child("quickBoard").rows("tiles").filter { it.text("id") == tile.id }
        val record = original.singleOrNull() ?: return null
        if (link(scope.account, salt, QuickTile(record)) != token) return null
        if (tile.bot.isNotBlank() && !scope.knows(tile.bot)) return null
        val destination = if (tile.kind == "page") tile["page"] else tile.type?.route
        if (destination != null && destination !in scope.routes) return null
        return tile
    }

    fun intent(context: Context, token: String): Intent {
        require(valid(token))
        return destination(context, "quick-actions").setData(Uri.parse("hq-local://favorite/" + token))
    }
}

internal fun HqModel.visitFavoriteShortcut(token: String) {
    val source = api
    val id = account?.key
    if (source == null || source.accountId != id || !currentGateway(source) || switching || !inForeground ||
        share != null || credentialsForm || pages.none { it.id == "quick-actions" } || favoriteOccupied?.invoke() == true) {
        notice = "Finish your edits and check the original gateway before opening this Favorite."
        return
    }
    val scope = QuickScope.from(source, pages.mapTo(mutableSetOf()) { it.id })
    val board = readBoard(prefs.quickState(), scope)
    val tile = FavoriteLauncher.resolve(token, prefs, scope, board)
    if (tile == null || tile.bot.isNotBlank() && shortcutRoster(bots, prefs).none { it.key == tile.bot }) {
        notice = "This Favorite changed or is unavailable. Check it on the original gateway."
        return
    }
    val page = board.pageOf(tile)
    if (page != board.selected) saveFavorites(board.choose(page).state())
    if (nav.page != "quick-actions") navigate("quick-actions")
    if (nav.page == "quick-actions") favoriteVisit = FavoriteVisit(token)
}

@Composable
internal fun FavoriteLauncherEffect(session: QuickSession) {
    val host = LocalFavoriteRows.current ?: return
    val model = host.model
    val nav = session.nav
    DisposableEffect(host, nav) {
        val guard = { nav.current != null || nav.dirty || nav.editing || nav.confirm != null ||
            host.review != null || host.applying || host.pinning != null }
        model.favoriteOccupied = guard
        onDispose { if (model.favoriteOccupied === guard) model.favoriteOccupied = null }
    }
    val visit = model.favoriteVisit ?: return
    LaunchedEffect(visit) {
        if (visit !== model.favoriteVisit) return@LaunchedEffect
        model.favoriteVisit = null
        val tile = FavoriteLauncher.resolve(visit.link, model.prefs, session.scope, session.board)
        if (tile == null || !host.active() || !session.current() || nav.current != null ||
            session.board.pageOf(tile) != session.board.selected) {
            model.notice = "The Favorite changed. Choose it again in Favorites."
            return@LaunchedEffect
        }
        nav.home(tile.id)
        // Same review, eligibility and draft behavior as a tap inside Favorites.
        session.activate(tile)
    }
}

@Composable
internal fun PinFavorite(host: FavoriteRowHost) {
    val tile = host.pinning ?: return
    val context = LocalContext.current
    var name by remember(tile.id) { mutableStateOf("HQ Favorite") }
    val model = host.model
    val source = host.api
    val cancel = { host.pinning = null }
    val board = remember(model.prefs, source) { readBoard(model.prefs.quickState(), QuickScope.from(source)) }
    fun ready() = host.pinning === tile && host.active() && !board.locked &&
        board.find(tile.id)?.signature == tile.signature && model.prefs.child("quickBoard").rows("tiles")
            .count { it.text("id") == tile.id } <= 1
    AlertDialog(onDismissRequest = cancel, title = { Text("Add Favorite to home screen") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(if (source.demo) "Try the shortcut in Home screen shortcuts. Your launcher stays unchanged."
                    else "Android will show this name. Open the shortcut to review the current Favorite in HQ.")
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(name, { value ->
                    if (value.length <= 28 && value.none { it.isISOControl() }) name = value
                }, Modifier.fillMaxWidth().testTag("quick.pin.name"), label = { Text("Shortcut name") }, singleLine = true)
                if (!ready()) Text("This Favorite changed. Reopen it to check the latest version.",
                    color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            Button(onClick = {
                if (!ready() || name.isBlank()) return@Button
                val salt = model.prefs.text(WORK_SALT).ifBlank { id() }
                val token = FavoriteLauncher.link(source.accountId, salt, tile) ?: return@Button
                if (model.prefs.text(WORK_SALT) != salt) model.set(WORK_SALT, salt)
                if (model.prefs.child("quickBoard").rows("tiles").none { it.text("id") == tile.id })
                    model.saveFavorites(board.state())
                cancel()
                if (source.demo) {
                    model.sampleFavoriteLink = token
                    model.notice = "Sample shortcut ready in Home screen shortcuts."
                } else if (!requestHomeShortcut(context, "favorite-" + token, name.trim(), FavoriteLauncher.intent(context, token))) {
                    model.notice = "This launcher can’t add the shortcut. Open it in Favorites instead."
                }
            }, modifier = Modifier.testTag("quick.pin.confirm"), enabled = name.isNotBlank() && ready()) {
                Text(if (source.demo) "Save sample" else "Continue")
            }
        }, dismissButton = { TextButton(cancel) { Text("Cancel") } })
}
