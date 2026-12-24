package com.hqbot.android.viewer

import com.hqbot.android.HqApi
import kotlinx.coroutines.delay

internal const val STUDIO_WIDTH = 1000
internal const val STUDIO_HEIGHT = 640
internal val studioProfiles = listOf("default", "ivy", "herald")

internal fun studioName(id: String) = when (id.lowercase()) {
    "ivy" -> "Ivy"
    "herald" -> "Herald"
    else -> "Otto"
}

// A local proofing desk. Its picture and the controls use the same coordinates, even when zoomed.
internal data class Studio(
    val bot: String,
    val browser: Boolean,
    val selected: Int,
    val reviewed: Set<Int> = emptySet(),
    val brief: Boolean = false,
    val following: Boolean = true,
    val notice: String = "",
) {
    val proof get() = names[selected]
    val done get() = selected in reviewed
    val summary get() = "$proof · " + (if (done) "Reviewed" else "In review") +
        if (notice.isBlank()) "" else " · $notice"

    fun apply(action: ManualAction, point: Fraction): Studio {
        if (!point.valid) return this
        fun choose(index: Int) = copy(selected = (index + names.size) % names.size, notice = "")
        fun review() = copy(reviewed = if (done) reviewed - selected else reviewed + selected, notice = "")
        return when (action) {
            ManualAction.Click -> {
                val x = point.x * STUDIO_WIDTH
                val y = point.y * STUDIO_HEIGHT
                when {
                    x in 76f..365f && y in 199f..468f -> choose(((y - 199) / 90).toInt())
                    x in 406f..923f && y in 477f..555f -> review()
                    x in 406f..923f && y in 186f..468f -> choose(selected + 1)
                    else -> copy(notice = "Choose a proof or its review button")
                }
            }
            ManualAction.Tab, ManualAction.Down, ManualAction.Forward -> choose(selected + 1)
            ManualAction.Up, ManualAction.Back -> choose(selected - 1)
            ManualAction.Enter -> review()
            ManualAction.Escape -> copy(selected = 0, notice = "First proof")
            ManualAction.Reload -> copy(notice = "Proofs refreshed")
        }
    }

    companion object {
        val names = listOf("Daybreak", "Tide pool", "After hours")
        val tabs = listOf(BrowserTab("proofs", "Print proofs"), BrowserTab("brief", "Art brief"))
    }
}

internal class StudioViewer(api: HqApi, target: ViewerTarget) : ViewerSession(api, target) {
    private var change = 0
    private var epoch = 1L
    private val hash = "012345abcdef"
    private val proofs = "a".repeat(24)
    private val brief = "b".repeat(24)

    override suspend fun checkSetup() {
        check(target.demo)
        state = if (target.browser) {
            ViewerState(
                step = ViewerStep.Ready,
                rows = listOf(
                    BrowserRow(proofs, "studio.example", target.sameChat, true),
                    BrowserRow(brief, "proofs.example", false, false),
                ),
            )
        } else {
            ViewerState(
                step = ViewerStep.Ready,
                screen = ScreenStatus(false, "Studio desktop · 1000×640", ScreenLease(false, null, epoch), null),
            )
        }
    }

    override suspend fun connect(row: BrowserRow?) {
        val second = row?.id == brief
        val desk = Studio(
            target.name, target.browser,
            selected = when (target.name) { "Ivy" -> 1; "Herald" -> 2; else -> 0 },
            brief = second,
            following = !second,
        )
        val watch = if (target.browser) WatchState(
            Studio.tabs, if (second) "brief" else "proofs", !second,
            if (second) Holder.Person else Holder.Bot, false, epoch, false, false, focus = "search",
        ) else null
        val gate = if (watch != null) ControlGate().observe(watch) else
            ControlGate().observe(state.screen?.lease, hash, true)
        state = state.copy(step = ViewerStep.Live, watch = watch, control = gate, studio = desk)
    }

    override suspend fun requestInput() {
        val id = ++change
        val waiting = state.watch?.copy(holder = Holder.Waiting, mine = true)
        if (waiting != null) state = state.copy(watch = waiting, control = state.control.observe(waiting))
        delay(450)
        if (id == change && current() && state.control.phase == Control.Requesting) transfer(true)
    }

    override suspend fun releaseInput() {
        ++change
        transfer(false)
    }

    private fun transfer(held: Boolean) {
        ++epoch
        val watch = state.watch?.copy(holder = if (held) Holder.Person else Holder.Bot, mine = held, epoch = epoch)
        val screen = state.screen?.copy(lease = ScreenLease(held, if (held) hash else null, epoch))
        val gate = if (watch != null) state.control.observe(watch) else state.control.observe(screen?.lease, hash, true)
        state = state.copy(watch = watch, screen = screen, control = gate)
    }

    override fun selectTab(id: String?) {
        state = state.copy(
            watch = state.watch?.copy(tab = id ?: "proofs", follow = id == null),
            studio = state.studio?.copy(brief = id == "brief", following = id == null, notice = ""),
        )
    }

    override fun browserPacket(data: org.json.JSONObject): Boolean {
        return state.studio != null
    }

    override fun pressKeys(keys: DisplayKeys): Boolean {
        val before = state.studio ?: return false
        val moved = when (keys.description) {
            "Shift + Tab", "Left", "Up" -> before.apply(ManualAction.Up, Fraction(.5f, .5f))
            "Tab", "Right", "Down" -> before.apply(ManualAction.Tab, Fraction(.5f, .5f))
            "Enter" -> before.apply(ManualAction.Enter, Fraction(.5f, .5f))
            else -> before
        }
        state = state.copy(studio = moved.copy(notice = keys.description))
        return true
    }

    override fun sendInput(action: ManualAction, point: Fraction, stamp: InputTarget) {
        state = state.copy(studio = state.studio?.apply(action, point))
    }
}
