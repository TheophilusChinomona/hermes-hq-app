package com.hqbot.android.clawdevices

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal sealed interface DeviceDetail {
    data class Machine(val id: String) : DeviceDetail
    data class Pending(val key: String) : DeviceDetail
    data object Gateway : DeviceDetail

    fun present(inventory: DeviceInventory): Boolean = when (this) {
        is Machine -> id in inventory.entries
        is Pending -> inventory.requests.any { it.key == key }
        Gateway -> inventory.gateway != null || inventory.system != null
    }
}

internal class DeviceReview(
    val entry: DeviceEntry,
    val kind: Unpair,
    val proof: PairingProof,
    val started: Long,
)

internal enum class DeviceWork(val label: String) {
    Loading("Refreshing devices…"),
    Inspecting("Loading node diagnostics…"),
    Checking("Checking the pairing again…"),
    Sending("Unpairing…"),
    Verifying("Verifying the change…"),
}

internal enum class DeviceNotice(val text: String, val error: Boolean = true) {
    Access("Access changed. Check the selected gateway and profile."),
    Offline("Couldn’t load the directory. Check your connection and refresh."),
    Partial("Some information is unavailable. Refresh to check again."),
    Missing("This entry is no longer in the directory.", false),
    Changed("The pairing changed or couldn’t be verified. Nothing was sent. Refresh and review it again."),
    Expired("The review expired. Check the device details again."),
    Uncertain("Unpairing couldn’t be confirmed. Refresh to check access. No request will be repeated."),
    DeviceRemoved("Device unpaired. The gateway confirmed the change.", false),
    NodeRemoved("Node unpaired. Check the device separately for any remaining access.", false),
}

internal data class DeviceView(
    val inventory: DeviceInventory? = null,
    val detail: DeviceDetail? = null,
    val report: NodeReport? = null,
    val diagnosticsFailed: Boolean = false,
    val review: DeviceReview? = null,
    val acknowledged: Boolean = false,
    val work: DeviceWork? = null,
    val notice: DeviceNotice? = null,
    val stale: Boolean = false,
    val uncertain: Set<String> = emptySet(),
) {
    val busy: Boolean get() = work != null
    val machine: DeviceEntry? get() = (detail as? DeviceDetail.Machine)?.let { inventory?.entries?.get(it.id) }
    val request: PairRequest? get() = (detail as? DeviceDetail.Pending)?.let { pending ->
        inventory?.requests?.firstOrNull { it.key == pending.key }
    }

    fun action(owner: DeviceOwner): Unpair? {
        val entry = machine ?: return null
        if (stale || entry.id in uncertain || inventory == null) return null
        return Unpair.entries.firstOrNull { inventory.proof(owner, entry.id, it) != null }
    }
}

/**
 * No JSON or caller-selected method crosses the write boundary. The session alone can mint this
 * request after a fresh comparison. Consumption must happen inside the original submit callback.
 */
internal class ReviewedDevice private constructor(
    private val kind: Unpair,
    private val target: String,
    private val authorized: () -> Boolean,
) {
    val method: String get() = kind.method
    private val available = AtomicBoolean(true)
    private val consumed = AtomicBoolean(false)

    fun consume(): JSONObject {
        check(available.compareAndSet(true, false) && authorized()) { "This device review is no longer valid." }
        consumed.set(true)
        return JSONObject().put(kind.field, target)
    }

    /** UI events run on the main dispatcher. Invalidation is also checked by consume on the host's dispatcher. */
    internal class Session(
        private val link: DeviceLink,
        private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    ) {
        val owner = link.owner
        private val mutable = MutableStateFlow(DeviceView())
        val state = mutable.asStateFlow()
        private var view: DeviceView
            get() = mutable.value
            set(value) { mutable.value = value }

        @Volatile private var epoch = 0L
        @Volatile private var resumed = false
        @Volatile private var closed = false
        private var sendingTo: String? = null

        private fun attached(ticket: Long) = !closed && resumed && ticket == epoch
        private fun current(ticket: Long) = attached(ticket) && link.current()
        private fun reader(ticket: Long) = DeviceReader(link) { attached(ticket) }
        private fun validTime(review: DeviceReview) = now() - review.started in 0L..REVIEW_MS
        private fun active(ticket: Long): Boolean {
            if (!attached(ticket)) return false
            if (link.current()) return true
            view = DeviceView(notice = DeviceNotice.Access)
            return false
        }

        fun resume() {
            if (!closed) resumed = true
        }

        fun pause() {
            if (closed || !resumed) return
            resumed = false
            epoch++
            val target = sendingTo
            sendingTo = null
            view = if (target != null) uncertain(target) else view.copy(
                review = null, acknowledged = false, work = null, stale = true,
            )
        }

        fun close() {
            closed = true
            resumed = false
            epoch++
            sendingTo = null
            view = DeviceView()
        }

        suspend fun refresh() {
            if (!active(epoch) || view.busy || view.review != null || !owner.available) return
            val ticket = ++epoch
            view = view.copy(work = DeviceWork.Loading, notice = null, report = null, diagnosticsFailed = false)
            try {
                val result = reader(ticket).load()
                if (!active(ticket)) return
                if (!result.loaded) {
                    view = view.copy(work = null, stale = true, notice = DeviceNotice.Offline)
                    return
                }
                val detail = view.detail?.takeIf { it.present(result) }
                val notice = when {
                    result.problems.isNotEmpty() -> DeviceNotice.Partial
                    detail != view.detail -> DeviceNotice.Missing
                    else -> null
                }
                view = DeviceView(result, detail, notice = notice, uncertain = view.uncertain)
            } catch (cancelled: CancellationException) {
                if (active(ticket)) view = view.copy(stale = true, work = null)
                throw cancelled
            } catch (_: Exception) {
                if (active(ticket)) view = DeviceView(notice = DeviceNotice.Access, uncertain = view.uncertain)
            }
        }

        fun open(detail: DeviceDetail) {
            if (!active(epoch) || view.busy || view.review != null) return
            val directory = view.inventory ?: return
            if (!detail.present(directory)) return
            view = view.copy(detail = detail, report = null, diagnosticsFailed = false,
                notice = view.notice?.takeIf { it.error })
        }

        fun back(): Boolean {
            when {
                view.review != null -> dismiss()
                view.work == DeviceWork.Checking -> {
                    epoch++
                    view = view.copy(work = null, stale = true, notice = DeviceNotice.Changed)
                }
                view.detail != null -> {
                    if (view.work == DeviceWork.Inspecting) {
                        epoch++
                        view = view.copy(work = null)
                    }
                    view = view.copy(detail = null, report = null, diagnosticsFailed = false)
                }
                else -> return false
            }
            return true
        }

        suspend fun inspectNode() {
            if (!active(epoch) || view.busy || view.stale || view.review != null ||
                DeviceRead.Describe.method !in owner.grants) return
            val node = view.machine?.node?.takeIf { it.explicitId } ?: return
            val ticket = ++epoch
            view = view.copy(work = DeviceWork.Inspecting, report = null, diagnosticsFailed = false)
            try {
                val result = reader(ticket).describe(node.id)
                if (active(ticket)) view = view.copy(work = null, report = result)
            } catch (_: TimeoutCancellationException) {
                if (active(ticket)) view = view.copy(work = null, diagnosticsFailed = true)
                currentCoroutineContext().ensureActive()
            } catch (cancelled: CancellationException) {
                if (active(ticket)) view = view.copy(work = null)
                throw cancelled
            } catch (_: Exception) {
                if (active(ticket)) view = view.copy(work = null, diagnosticsFailed = true)
            }
        }

        // Bind the click to the exact row the UI drew, even if an intervening refresh selected the same ID.
        fun review(entry: DeviceEntry, kind: Unpair) {
            if (!active(epoch) || view.busy || view.review != null || view.machine !== entry || view.action(owner) != kind) return
            val proof = view.inventory?.proof(owner, entry.id, kind) ?: return
            view = view.copy(review = DeviceReview(entry, kind, proof, now()), acknowledged = false, notice = null)
        }

        fun acknowledge(review: DeviceReview, checked: Boolean) {
            if (!active(epoch) || view.review !== review) return
            if (!validTime(review)) expire(review) else view = view.copy(acknowledged = checked)
        }

        fun expire(review: DeviceReview) {
            if (view.review === review) view = view.copy(review = null, acknowledged = false, notice = DeviceNotice.Expired)
        }

        fun dismiss() {
            view = view.copy(review = null, acknowledged = false)
        }

        private fun uncertain(id: String) = view.copy(
            review = null, acknowledged = false, work = null, stale = true, notice = DeviceNotice.Uncertain,
            uncertain = view.uncertain + id,
        )

        suspend fun confirm(review: DeviceReview) {
            currentCoroutineContext().ensureActive()
            if (!active(epoch) || view.busy || view.review !== review || !view.acknowledged ||
                view.machine !== review.entry || view.action(owner) != review.kind) return
            if (!validTime(review)) {
                expire(review)
                return
            }
            // Lock synchronously, before the first read. Neither a second tap nor a recomposition can replay it.
            val ticket = ++epoch
            val target = review.entry.id
            view = view.copy(review = null, acknowledged = false, work = DeviceWork.Checking, notice = null)
            var submitted = false
            try {
                val checkedAt = now()
                val reader = reader(ticket)
                val fresh = reader.load(includeStatus = false)
                if (!active(ticket)) return
                if (!validTime(review) || now() - checkedAt !in 0L..15_000L ||
                    fresh.proof(owner, target, review.kind) != review.proof) {
                    view = view.copy(work = null, stale = true, notice = DeviceNotice.Changed)
                    return
                }
                val sentAt = now()
                sendingTo = target
                view = view.copy(work = DeviceWork.Sending)
                val accepted = withTimeout(20_000L) {
                    val job = currentCoroutineContext().job
                    val authorized = {
                        job.isActive && current(ticket) && validTime(review) && now() - sentAt in 0L..10_000L &&
                            now() - checkedAt in 0L..15_000L &&
                            owner.allows(review.kind) && target != owner.self && view.machine === review.entry &&
                            view.work == DeviceWork.Sending
                    }
                    check(authorized())
                    val operation = ReviewedDevice(review.kind, target, authorized)
                    submitted = true
                    val reply = try {
                        link.submit(operation)
                    } finally {
                        operation.available.set(false)
                    }
                    operation.consumed.get() && current(ticket) && DeviceWire(owner).acknowledged(reply, review.kind, target)
                }
                if (!active(ticket)) return
                if (!accepted) {
                    view = uncertain(target)
                    return
                }
                view = view.copy(work = DeviceWork.Verifying)
                val result = reader.load()
                if (!active(ticket)) return
                if (!result.confirmsRemoval(owner, review)) {
                    view = uncertain(target)
                    return
                }
                val notice = if (review.kind == Unpair.Node) DeviceNotice.NodeRemoved else DeviceNotice.DeviceRemoved
                view = DeviceView(inventory = result, notice = notice, uncertain = view.uncertain)
            } catch (error: Exception) {
                if (active(ticket)) {
                    view = if (submitted) uncertain(target) else view.copy(
                        work = null, stale = true, notice = DeviceNotice.Changed,
                    )
                }
                if (error is CancellationException) currentCoroutineContext().ensureActive()
            } finally {
                if (ticket == epoch) sendingTo = null
            }
        }

        companion object {
            const val REVIEW_MS = 120_000L
        }
    }
}
