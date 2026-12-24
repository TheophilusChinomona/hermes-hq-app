package com.hqbot.android

import androidx.compose.runtime.staticCompositionLocalOf
import com.hqbot.android.library.GatewayPath
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TilePin
import com.hqbot.android.quick.*

/** Navigation is local to one foreground connection. The shared Favorite grants no preview permission. */
internal data class FavoriteTileTarget(val page: Boolean, val id: String, val name: String) {
    fun resolve(board: TileBoard): Pair<String, TilePin?>? {
        if (id.isBlank()) return null
        if (page) {
            val found = board.pages.singleOrNull { it.id == id } ?: return null
            if (name.isNotBlank() && name != found.name) return null
            return found.id to null
        }
        val pin = board.pins.singleOrNull { it.id == id } ?: return null
        if (!board.available(pin) || name.isNotBlank() && name != pin.name) return null
        return pin.page to pin
    }
}

internal class FavoriteTileVisit(
    val target: FavoriteTileTarget,
    val current: () -> Boolean,
    val consume: () -> Boolean
)
internal val LocalFavoriteTileVisit = staticCompositionLocalOf<FavoriteTileVisit?> { null }

internal fun HqModel.openFavoriteTile(origin: MobileGateway, tile: QuickTile) {
    if (nav.page != "quick-actions" || api !== origin || !currentGateway(origin) || !inForeground ||
        switching || widgetJump != null || pages.none { it.id == "pinned" }) {
        notice = "Tiles is unavailable on this gateway."
        return
    }
    val page = tile.kind == "dashboard-page"
    val destination = FavoriteTileTarget(page, tile.target(), tile[if (page) "dashboardPageName" else "pinName"])
    navigate("pinned")
    if (nav.page != "pinned") return
    val route = nav
    fun active() = nav == route && origin === api && currentGateway(origin) && inForeground &&
        !switching && !credentialsForm
    lateinit var visit: FavoriteTileVisit
    visit = FavoriteTileVisit(destination, ::active) {
        val selected = favoriteTile === visit
        if (selected) favoriteTile = null
        selected && active()
    }
    favoriteTile = visit
}

internal fun QuickTile.folderTarget(active: String, available: List<String>): Pair<String, String>? {
    if (kind != "files-folder") return null
    val owner = bot.ifBlank { active }
    val path = GatewayPath.normal(this["folderPath"]) ?: return null
    if (owner.isBlank() || available.count { it == owner } != 1) return null
    return owner to path
}

internal fun HqModel.openFavoriteFolder(origin: MobileGateway, tile: QuickTile) {
    val entry = tile.folderTarget(origin.profile, shortcutRoster(bots, prefs).map { it.key })
    if (entry == null || nav.page != "quick-actions" || api !== origin || !currentGateway(origin) ||
        !inForeground || switching || pages.none { it.id == "files" } || entry.first !in origin.profiles) {
        notice = "Check the folder and Bot in Favorites."
        return
    }
    navigate("files")
    if (nav.page == "files") folderEntry = entry
}
