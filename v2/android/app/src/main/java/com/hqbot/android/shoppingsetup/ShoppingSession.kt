package com.hqbot.android.shoppingsetup

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal interface ShoppingGateway {
    suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject
    suspend fun rpc(method: String, params: JSONObject): JSONObject
}

internal class ShoppingOwner(
    private val accountId: String,
    val readOnly: Boolean,
    val demo: Boolean,
) {
    fun matches(
        account: String,
        profile: String,
        profiles: List<String>,
        locked: Boolean,
        fictional: Boolean,
        current: Boolean,
    ): Boolean = current && accountId.isNotBlank() && accountId == account &&
        profile == DEFAULT_BOT && DEFAULT_BOT in profiles && locked == readOnly && fictional == demo
}

internal data class Notice(val text: String, val error: Boolean = false)
internal data class ProviderView(
    val connection: Connection? = null,
    val busy: Boolean = false,
    val notice: Notice? = null,
)

internal class Review(val change: Change, val snapshot: Connection)

// Only these presentation fields can reach the screen. A new handle invalidates an old button.
internal class Waiting(
    val provider: Provider,
    val stage: Stage,
    val host: String?,
    val phrase: String?,
    val opened: Boolean,
    val expiresAt: Long,
)

internal data class ShoppingView(
    val link: ProviderView = ProviderView(),
    val shop: ProviderView = ProviderView(),
    val review: Review? = null,
    val waiting: Waiting? = null,
    val showProgress: Boolean = false,
    val changing: Boolean = false,
    val unavailable: Boolean = false,
) {
    operator fun get(provider: Provider) = if (provider == Provider.Link) link else shop

    fun replacing(provider: Provider, view: ProviderView) =
        if (provider == Provider.Link) copy(link = view) else copy(shop = view)
}

private class AccessChanged : Exception()
private class Paused : Exception()
private class LaunchFailed : Exception()
private enum class Work { Refresh, Change, StartShop, Check, Open, Cancel }

// One instance per visible gateway, never retained in a ViewModel or saved across process death.
// All transitions run on the screen's coroutine scope. There is no poller or automatic resubmission.
internal class ShoppingSession(
    private val gateway: ShoppingGateway,
    private val owner: ShoppingOwner,
    private val current: () -> Boolean,
    private val foreground: () -> Boolean,
    private val now: () -> Long,
    private val onOpen: (String) -> Unit,
) {
    private val mutable = MutableStateFlow(ShoppingView())
    val view = mutable.asStateFlow()
    private var screen: ShoppingView
        get() = mutable.value
        set(value) { mutable.value = value }

    private val demo = gateway as? FictionalShopping
    private var closed = false
    private var step: SetupStep? = null

    init {
        require(owner.demo == (demo != null))
    }

    fun close() {
        closed = true
        step = null
        screen = ShoppingView(unavailable = true)
    }

    private fun allowed(write: Boolean = false): Boolean =
        !closed && (!write || !owner.readOnly) && current()

    private suspend fun checkpoint(write: Boolean = false) {
        currentCoroutineContext().ensureActive()
        if (!allowed(write)) throw AccessChanged()
        if (!foreground()) throw Paused()
    }

    private suspend fun request(path: String, method: String = "GET", body: JSONObject? = null): JSONObject {
        checkpoint(write = method != "GET")
        val reply = withTimeout(35_000L) { gateway.request(path, method, body, DEFAULT_BOT) }
        checkpoint()
        return reply.confirmed()
    }

    private suspend fun rpc(method: String, params: JSONObject = JSONObject()): JSONObject {
        params.put("profile", DEFAULT_BOT)
        checkpoint(write = method != "mcp.servers.list" && method != "mcp.servers.status")
        val reply = withTimeout(35_000L) { gateway.rpc(method, params) }
        checkpoint()
        return reply.confirmed()
    }

    private suspend fun status(provider: Provider): Connection {
        if (provider == Provider.Link) return readLink(request(LINK_ROOT))
        val server = readShop(rpc("mcp.servers.list"))
        if (server !is ShopServer || !server.enabled) return server
        val health = try {
            readShopHealth(rpc("mcp.servers.status"), server.name)
        } catch (e: InvalidReply) {
            throw e
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // A gateway can list connectors without reporting their health. Preserve this
            // distinction instead of equating a public catalog connection with sign-in.
            checkpoint()
            Health.Unknown
        }
        return if (health == Health.Unknown) server else server.copy(health = health)
    }

    private fun show(provider: Provider, connection: Connection?, notice: Notice? = null) {
        screen = screen.replacing(provider, ProviderView(connection, screen[provider].busy, notice))
    }

    private fun finish() {
        step = null
        screen = screen.copy(review = null, waiting = null, showProgress = false)
    }

    private fun fail(provider: Provider, work: Work, reason: Exception) {
        if (closed) return
        if (reason is AccessChanged || !allowed()) {
            close()
            return
        }
        val waiting = screen.waiting?.provider == provider
        val message = when {
            reason is LaunchFailed -> "Couldn’t open the browser. Check your browser settings and try again."
            work == Work.Cancel -> "Cancellation wasn’t confirmed. Check sign-in before trying again."
            waiting && reason is InvalidReply -> "The setup response didn’t match. Cancel setup or stop here and refresh."
            waiting -> "Couldn’t check sign-in. Check your connection, then try again or cancel setup."
            work == Work.Refresh -> "Couldn’t check this account. Check the gateway connection and refresh."
            work == Work.StartShop -> "Shop sign-in couldn’t start here. Refresh to check the account, or sign in through HQ on the gateway computer."
            else -> "The gateway didn’t confirm the change. Refresh to check the result before trying again."
        }
        // After an uncertain write a fresh review is mandatory. Never retry the write here.
        if (!waiting && screen.review?.change?.provider == provider) finish()
        val keep = waiting || reason is LaunchFailed
        show(provider, if (keep) screen[provider].connection else null, Notice(message, true))
    }

    private suspend fun run(provider: Provider, work: Work, action: suspend () -> Unit) {
        if (closed || screen[provider].busy || screen.changing) return
        if (work != Work.Refresh) screen = screen.copy(changing = true)
        screen = screen.replacing(provider, screen[provider].copy(busy = true, notice = null))
        try {
            checkpoint(write = work != Work.Refresh)
            action()
        } catch (e: CancellationException) {
            currentCoroutineContext().ensureActive()
            fail(provider, work, e)
        } catch (e: Exception) {
            fail(provider, work, e)
        } finally {
            if (!closed) {
                screen = screen.replacing(provider, screen[provider].copy(busy = false))
                if (work != Work.Refresh) screen = screen.copy(changing = false)
            }
        }
    }

    suspend fun refresh(provider: Provider) {
        if (screen.review != null || screen.waiting != null) return
        run(provider, Work.Refresh) { show(provider, status(provider)) }
    }

    fun review(change: Change) {
        if (!allowed(write = true) || !foreground() || screen.changing ||
            screen.review != null || screen.waiting != null
        ) return
        val section = screen[change.provider]
        val snapshot = section.connection ?: return
        if (!section.busy && change in snapshot.actions) screen = screen.copy(review = Review(change, snapshot))
    }

    fun dismissReview(review: Review) {
        // Also invalidate a confirmation whose preflight is still reading the gateway.
        if (screen.review === review) screen = screen.copy(review = null)
    }

    suspend fun confirm(review: Review) {
        if (screen.review !== review) return
        val change = review.change
        val provider = change.provider
        val work = if (change == Change.SignIn || change == Change.SignInAgain) Work.StartShop else Work.Change
        run(provider, work) {
            val fresh = status(provider)
            if (screen.review !== review) return@run
            screen = screen.copy(review = null)
            if (fresh != review.snapshot || change !in fresh.actions) {
                show(provider, fresh, Notice("The connection changed. Review the latest status before continuing.", true))
                return@run
            }
            when (change) {
                Change.Connect, Change.Repair, Change.Reconnect -> {
                    val reply = request("$LINK_ROOT/connect", "POST", JSONObject().put("client_name", "Hermes Agent"))
                    accept(provider, linkStep(reply))
                }
                Change.Manage -> {
                    if (demo == null) launchBrowser(ProviderPage.settings)
                    else show(provider, fresh, Notice("Demo settings stay on this device. No browser was opened."))
                }
                Change.Disconnect -> {
                    request(LINK_ROOT, "DELETE")
                    verify(provider, "Link disconnected.") { it is LinkStatus && it.supported && !it.signedIn }
                }
                Change.Install -> {
                    val added = rpc("mcp.servers.add", JSONObject().put("name", "shop").put("config", shopConfig()))
                    valid(added.opt("ok") == true && added.opt("name") == "shop")
                    verify(provider, "Shop Pay installed. Sign in to connect your account.") {
                        it is ShopServer && it.name == "shop" && it.enabled && it.configurable
                    }
                }
                Change.SignIn, Change.SignInAgain -> {
                    val name = (fresh as ShopServer).name
                    accept(provider, shopStep(request("/api/mcp/servers/$name/auth", "POST")))
                }
                Change.Enable, Change.Disable -> {
                    val name = (fresh as ShopServer).name
                    val enable = change == Change.Enable
                    request("/api/mcp/servers/$name/enabled", "PUT", JSONObject().put("enabled", enable))
                    verify(provider, if (enable) "Shop Pay turned on." else "Shop Pay turned off.") {
                        it is ShopServer && it.name == name && it.configurable && it.enabled == enable
                    }
                }
                Change.Remove -> {
                    val name = (fresh as ShopServer).name
                    val removed = rpc("mcp.servers.remove", JSONObject().put("name", name))
                    valid(removed.opt("removed") == true)
                    val after = readShop(rpc("mcp.servers.list"), removedName = name)
                    valid(after == ShopMissing)
                    show(provider, after, Notice("Shop Pay removed. Manage the provider’s access separately in Shop."))
                }
            }
        }
    }

    private suspend fun verify(provider: Provider, success: String, confirmed: (Connection) -> Boolean) {
        val after = status(provider)
        val result = if (confirmed(after)) Notice(success)
        else Notice("The gateway hasn’t confirmed the requested change. Check the latest status and refresh.", true)
        show(provider, after, result)
    }

    private suspend fun launchBrowser(page: ProviderPage) {
        checkpoint(write = true)
        valid(demo == null)
        try {
            page.launch(onOpen)
        } catch (_: Exception) {
            throw LaunchFailed()
        }
    }

    private suspend fun accept(provider: Provider, next: SetupStep, opened: Boolean = false) {
        val previous = screen.waiting
        val before = screen[provider].connection
        when (next.stage) {
            Stage.Done, Stage.Failed, Stage.Cancelled -> {
                finish()
                if (next.stage == Stage.Done) {
                    verify(provider, "Sign-in confirmed.") {
                        when (it) {
                            is LinkStatus -> it.supported && it.signedIn && !it.needsRepair
                            is ShopServer -> it.verified && it.name == (before as? ShopServer)?.name
                            else -> false
                        }
                    }
                } else {
                    val notice = if (next.stage == Stage.Cancelled) Notice("Sign-in cancelled.")
                    else Notice("Sign-in didn’t finish. Check the gateway, then start a new sign-in.", true)
                    show(provider, status(provider), notice)
                }
            }
            else -> {
                val limit = previous?.expiresAt ?: (now() + if (provider == Provider.Link) 900_000L else 360_000L)
                val samePage = step?.page?.matches(next.page) == true
                val launched = opened || (samePage && previous?.opened == true)
                step = next
                screen = screen.copy(
                    waiting = Waiting(provider, next.stage, next.page?.host, next.page?.phrase, launched, limit),
                    showProgress = previous == null || screen.showProgress,
                )
                expireIfNeeded()
            }
        }
    }

    private suspend fun follow(provider: Provider, active: SetupStep): SetupStep = when (provider) {
        Provider.Link -> linkStep(request("$LINK_ROOT/connect/${active.id}"), active.id)
        Provider.Shop -> shopStep(request("$SHOP_FLOWS${active.id}"), active)
    }

    fun expireIfNeeded() {
        val waiting = screen.waiting ?: return
        if (now() < waiting.expiresAt) return
        finish()
        show(waiting.provider, null, Notice("Setup expired on this device. Refresh before starting again.", true))
    }

    fun displayProgress(waiting: Waiting, visible: Boolean) {
        if (screen.waiting !== waiting || (visible && screen[waiting.provider].busy)) return
        expireIfNeeded()
        if (screen.waiting === waiting) screen = screen.copy(showProgress = visible)
    }

    private suspend fun withSetup(waiting: Waiting, work: Work, action: suspend (SetupStep) -> Unit) {
        expireIfNeeded()
        if (screen.waiting !== waiting) return
        val active = step ?: return
        run(waiting.provider, work) {
            val next = follow(waiting.provider, active)
            expireIfNeeded()
            if (screen.waiting !== waiting) return@run
            if (work == Work.Open && !screen.showProgress) return@run
            when (next.stage) {
                Stage.Done, Stage.Failed, Stage.Cancelled -> accept(waiting.provider, next)
                else -> action(next)
            }
        }
    }

    suspend fun check(waiting: Waiting) {
        withSetup(waiting, Work.Check) { accept(waiting.provider, it) }
    }

    // Opening the browser and cancelling a gateway flow are separate, deliberate actions.
    // The setup must still belong to the same connector and account at dispatch time.
    private suspend fun stillBound(waiting: Waiting): Boolean {
        val provider = waiting.provider
        val fresh = status(provider)
        if (screen.waiting !== waiting) return false
        val before = screen[provider].connection
        // Installation can legitimately change Link's CLI and connector flags mid-job.
        val same = when {
            fresh is LinkStatus && before is LinkStatus -> fresh.supported && fresh.signedIn == before.signedIn
            // Health can change while authenticating. Name, ownership, access and sign-in must still match.
            fresh is ShopServer && before is ShopServer -> fresh.copy(health = before.health) == before
            else -> false
        }
        if (!same) {
            finish()
            show(provider, fresh, Notice("The connection changed. Review it before continuing.", true))
            return false
        }
        expireIfNeeded()
        return screen.waiting === waiting
    }

    suspend fun open(waiting: Waiting, simulateError: Boolean = false) {
        if (!screen.showProgress || waiting.stage != Stage.Authorize || waiting.opened ||
            (simulateError && demo == null)
        ) return
        withSetup(waiting, Work.Open) { next ->
            if (step?.page?.matches(next.page) != true || next.page == null) {
                accept(waiting.provider, next)
                show(waiting.provider, screen[waiting.provider].connection,
                    Notice("The sign-in page changed. Review the new details before continuing.", true))
                return@withSetup
            }
            if (!stillBound(waiting) || !screen.showProgress) return@withSetup
            checkpoint(write = true)
            if (demo != null) demo.finishSignIn(waiting.provider, simulateError)
            else launchBrowser(next.page)
            if (screen.waiting === waiting) accept(waiting.provider, next, opened = true)
        }
    }

    suspend fun cancel(waiting: Waiting) {
        if (waiting.provider == Provider.Link) {
            stopHere(waiting)
            return
        }
        withSetup(waiting, Work.Cancel) { active ->
            if (!stillBound(waiting)) return@withSetup
            val reply = request("$SHOP_FLOWS${active.id}", "DELETE")
            valid(reply.opt("ok") == true && reply.opt("status") == "cancelled")
            if (reply.has("flow_id")) valid(reply.opt("flow_id") == active.id)
            if (reply.has("id")) valid(reply.opt("id") == active.id)
            finish()
            show(Provider.Shop, screen.shop.connection, Notice("Shop Pay sign-in cancelled."))
        }
    }

    fun stopHere(waiting: Waiting) {
        if (screen.waiting !== waiting || screen[waiting.provider].busy) return
        finish()
        if (demo != null) {
            demo.discard(waiting.provider)
            show(waiting.provider, screen[waiting.provider].connection, Notice("Demo setup cancelled."))
        } else {
            show(waiting.provider, null, Notice("Stopped on this device. Setup may continue on the gateway. Refresh to check."))
        }
    }
}
