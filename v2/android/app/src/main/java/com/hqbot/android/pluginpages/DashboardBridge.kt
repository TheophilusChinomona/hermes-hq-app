package com.hqbot.android.pluginpages

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hqbot.android.GatewayError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal class DashboardReview(
    val request: DashboardRequest, val finish: (Int, String) -> Unit,
)

/** One window, one pending review. Never infer permission from a page's own confirmation. */
internal class DashboardBridge(
    private val session: DashboardSession, parent: CoroutineScope, private val current: () -> Boolean,
) {
    private val jobs = CoroutineScope(parent.coroutineContext + SupervisorJob(parent.coroutineContext[Job]))
    private val outstanding = mutableSetOf<Int>()
    private var writing = false
    var review by mutableStateOf<DashboardReview?>(null)
        private set
    var ready by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    fun active() = jobs.isActive && current()
    fun fail() {
        if (active()) error = "This dashboard couldn’t start. Check that the plugin has a mobile page, then try again."
        close()
    }

    fun receive(raw: String, send: (String) -> Unit) {
        if (!active() || raw.length > 65_536) return
        val data = runCatching { checkPageJson(raw); JSONObject(raw) }.getOrNull() ?: return
        when (data.stringField("state")) {
            "ready" -> { ready = true; return }
            "script-error", "crashed", "unregistered" -> { fail(); return }
        }
        val id = data.opt("id") as? Int ?: return
        if (id <= 0 || id in outstanding) return
        fun reply(code: Int, body: String) {
            if (!active()) return
            val answer = JSONObject().put("status", code).put("body", if (code == 200) body else "")
            if (code != 200) answer.put("words", "HQ couldn’t complete this page request.")
            send(JSONObject().put("id", id).put("response", answer).toString())
        }
        if (outstanding.size >= 8) return reply(429, "")
        val input = data.optJSONObject("message") ?: return reply(400, "")
        val request = DashboardRequest.parse(session.page, input, session.readOnly) ?: return reply(403, "")
        outstanding.add(id)
        val action = DashboardReview(request) { code, body ->
            if (outstanding.remove(id)) reply(code, body)
        }
        when {
            !request.changes -> perform(action)
            !ready || review != null || writing -> action.finish(409, "")
            else -> review = action
        }
    }

    fun resolve(action: DashboardReview, accept: Boolean) {
        if (review !== action) return
        review = null
        if (!accept || !active() || session.readOnly || writing) action.finish(403, "")
        else perform(action)
    }

    private fun perform(action: DashboardReview) {
        val write = action.request.changes
        if (write) writing = true
        jobs.launch {
            try {
                val answer = withTimeoutOrNull(30_000) { session.answer(action.request, confirmed = write) }
                if (answer == null) reject(action, 408)
                else action.finish(200, answer)
            } catch (e: CancellationException) {
                throw e
            } catch (e: PageProblem) {
                reject(action, if (e.issue == PluginPageIssue.CHANGED) 409 else 422)
            } catch (e: GatewayError) {
                reject(action, e.code.takeIf { it in 400..599 } ?: 503)
            } catch (_: Exception) {
                reject(action, 503)
            } finally {
                if (write) writing = false
            }
        }
    }

    private fun reject(action: DashboardReview, code: Int) {
        if (active()) {
            problem = when {
                action.request.changes -> "The change wasn’t verified. Reload the page to check the result before trying again."
                code == 404 -> "This page’s data is unavailable. A new plugin may need a gateway restart."
                else -> "The plugin couldn’t load some data. Reload the page to try again."
            }
            action.finish(code, "")
        }
    }

    fun close() {
        review = null
        jobs.cancel()
        outstanding.clear()
    }
}
