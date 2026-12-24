package com.hqbot.android.work

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/** Hermes may enable a paused schedule before /trigger finishes. Only the reviewed run is requested.
 * Each read checks live ownership and the original definition before a pause can be issued.
 */
internal class PausedJobRun(
    private val read: suspend () -> JSONObject,
    private val trigger: suspend () -> Unit,
    private val pause: suspend () -> Unit,
) {
    private var requested = false
    private var attemptedPause = false

    private suspend fun restore(row: JSONObject) {
        if (row.jobEnded || row.isPaused || attemptedPause) return
        if (row.opt("enabled") != true || row.str("state").isBlank()) return
        attemptedPause = true
        pause()
    }

    private suspend fun confirmPaused() {
        val verified = try {
            withTimeoutOrNull(30_000) {
                val latest = read()
                // A failed trigger can still have taken effect. A lost pause receipt
                // gets a fresh read, never a second mutation.
                if (!attemptedPause && !latest.isPaused && !latest.jobEnded) {
                    try { restore(latest) }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { /* Inspect the resulting state below. */ }
                }
                val saved = if (attemptedPause) read() else latest
                saved.jobEnded || saved.opt("enabled") == false && saved.str("state") in setOf("paused", "disabled")
            } == true
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { false }
        if (!verified) throw WorkUnconfirmed(
            "HQ couldn’t verify the pause. Check the schedule in Jobs now. The run may already have started.")
    }

    suspend fun start(pollMillis: Long = 250) = supervisorScope {
        require(pollMillis > 0)
        check(!requested)
        currentCoroutineContext().ensureActive()
        requested = true
        val posted = async(start = CoroutineStart.UNDISPATCHED) { trigger() }
        try {
            while (!posted.isCompleted && !attemptedPause) {
                if (withTimeoutOrNull(pollMillis) { posted.join() } != null || posted.isCompleted) break
                try {
                    val row = withTimeoutOrNull(2_000) { read() } ?: continue
                    restore(row)
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { break }
            }
            posted.await()
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { unconfirmed("the run request") }
        finally {
            withContext(NonCancellable) {
                posted.join()
                confirmPaused()
            }
        }
    }
}
