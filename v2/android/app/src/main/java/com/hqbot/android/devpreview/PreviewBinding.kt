package com.hqbot.android.devpreview

import java.io.Closeable
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

interface PreviewSource : Closeable {
    /** Blocking, for one already reviewed server. The argument always starts with a single slash. */
    fun get(pathAndQuery: String): PreviewFile?
}

data class PreviewFile(val mime: String, val bytes: ByteArray)

/**
 * One explicit Open owns one binding. Capture the original account predicate
 * and factory. A recomposition must never retarget an existing page or retry.
 *
 * Only load() touches the blocking factory and reader. close() can run during
 * either call, including when a stopped activity is still waiting for a result.
 */
internal class PreviewBinding(
    val start: PreviewAddress,
    private val open: (Int) -> PreviewSource,
    private val current: () -> Boolean,
    private val releaseOn: Executor,
) : Closeable {
    private val closed = AtomicBoolean()
    private val reading = AtomicBoolean()
    private val source = AtomicReference<PreviewSource?>()

    fun active(): Boolean {
        if (closed.get()) return false
        if (!isCurrent(current)) close()
        return !closed.get()
    }

    fun load(address: PreviewAddress): PreviewDocument? {
        if (address.port != start.port || !active() || !reading.compareAndSet(false, true)) return null
        try {
            val reader = source.get() ?: createSource() ?: return null
            val page = buildPreviewDocument(address) { file ->
                if (file.port != start.port || !active()) null
                else {
                    val result = reader.get(file.pathAndQuery)
                    if (active()) result else null
                }
            }
            if (page == null) release()
            return if (active()) page else null
        } catch (_: Exception) {
            // Never copy an upstream exception, address, or response into an error message.
            active()
            release()
            return null
        } finally {
            reading.set(false)
        }
    }

    private fun createSource(): PreviewSource? {
        if (!active()) return null
        val reader = start.port?.let(open) ?: SamplePreviewSource()
        source.set(reader)
        // close() may have won before the factory returned.
        if (!active()) {
            release()
            return null
        }
        return reader
    }

    private fun release() {
        val reader = source.getAndSet(null) ?: return
        releaseOn.execute {
            try {
                reader.close()
            } catch (_: Exception) {
                // The binding has already forgotten this source.
            }
        }
    }

    override fun close() {
        closed.set(true)
        release()
    }
}

internal fun isCurrent(check: () -> Boolean): Boolean = try {
    check()
} catch (_: Exception) {
    false
}
