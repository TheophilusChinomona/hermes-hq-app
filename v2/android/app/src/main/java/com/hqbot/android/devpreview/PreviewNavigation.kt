package com.hqbot.android.devpreview

import java.io.Closeable
import java.util.concurrent.Executor

/** UI-thread owner for a single presentation in one chat. Expiry is terminal. */
internal class PreviewOwner(
    private val demo: Boolean,
    available: Boolean,
    private val open: (Int) -> PreviewSource,
    private val current: () -> Boolean,
    private val releaseOn: Executor,
) : Closeable {
    private var watchAccount = !demo && (available || isCurrent(current))
    private var binding: PreviewBinding? = null
    private var closed = false
    @Volatile private var latestCheck = current

    // A new predicate can veto a read. It cannot grant access on behalf of
    // the original account, even if the replacement account is also online.
    private fun sameAccount(): Boolean {
        val check = latestCheck
        return isCurrent(current) && (check === current || isCurrent(check))
    }

    fun valid(available: Boolean, reported: () -> Boolean = latestCheck): Boolean {
        if (closed) return false
        latestCheck = reported
        if (available && !demo) watchAccount = true
        val active = binding
        if ((watchAccount && !sameAccount()) ||
            (active?.start?.port != null && !available) ||
            active?.active() == false
        ) close()
        return !closed
    }

    fun begin(address: PreviewAddress, available: Boolean): PreviewVisit? {
        if (!valid(available) || (address.port != null && (demo || !available))) return null
        reset()
        val check: () -> Boolean = if (watchAccount) ::sameAccount else ({ true })
        val next = PreviewBinding(address, open, check, releaseOn)
        binding = next
        return PreviewVisit(next)
    }

    fun reset() {
        binding?.close()
        binding = null
    }

    override fun close() {
        closed = true
        reset()
    }
}

internal enum class PreviewFailure { Read, Renderer }

/** Keep the loaded page while trying the next one. No WebView history is trusted. */
internal class PreviewVisit(
    val binding: PreviewBinding,
    val history: PreviewHistory = PreviewHistory(binding.start),
    val document: PreviewDocument? = null,
    val target: PreviewHistory = history,
    val failure: PreviewFailure? = null,
    val loading: Boolean = true,
) {
    fun request(next: PreviewHistory): PreviewVisit {
        if (loading || next.address.port != binding.start.port) return this
        return PreviewVisit(binding, history, document, next)
    }

    fun follow(from: PreviewDocument, address: PreviewAddress): PreviewVisit {
        if (from !== document || failure != null || loading) return this
        return history.visit(address)?.let(::request) ?: this
    }

    fun complete(result: PreviewDocument?): PreviewVisit {
        if (!loading) return this
        return if (result == null) {
            PreviewVisit(binding, history, document, target, PreviewFailure.Read, loading = false)
        } else {
            PreviewVisit(binding, target, result, loading = false)
        }
    }

    fun rendererFailed(from: PreviewDocument): PreviewVisit {
        if (from !== document) return this
        // If the old renderer goes away during a new read, leave that read alone.
        if (loading) return PreviewVisit(binding, history, null, target)
        return PreviewVisit(binding, history, failure = PreviewFailure.Renderer, loading = false)
    }

    fun dismissFailure(): PreviewVisit? =
        document?.let { PreviewVisit(binding, history, it, loading = false) }
}
