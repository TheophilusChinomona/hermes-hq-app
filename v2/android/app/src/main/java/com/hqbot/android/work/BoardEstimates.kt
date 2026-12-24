package com.hqbot.android.work

import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/** An estimate follows its card through the detail stack. It is never a board-wide write lock. */
internal class BoardEstimates {
    private data class Entry(val input: JSONObject, val result: String? = null, val failed: Boolean = false)
    private val requests = mutableStateMapOf<Pair<String, String>, Entry>()

    fun pending(board: String, id: String) = requests[board to id]?.result == null && (board to id) in requests

    fun label(board: String, card: JSONObject): String? {
        val request = requests[board to card.id] ?: return null
        return when {
            !cardUnchanged(request.input, card) -> "The card changed. Request a new estimate."
            request.result == null -> "Estimating effort…"
            request.failed -> "The estimate couldn’t be confirmed."
            else -> request.result
        }
    }

    fun request(
        scope: CoroutineScope, board: String, card: JSONObject,
        fetch: suspend (JSONObject) -> JSONObject, onFailure: (Exception) -> Unit,
    ) {
        val key = board to card.id
        if (board.isBlank() || card.id.isBlank() || pending(board, card.id)) return
        if (requests.size >= 40 && key !in requests) {
            val oldest = requests.entries.firstOrNull { it.value.result != null }?.key
            if (oldest == null) {
                onFailure(IllegalStateException("Wait for another estimate to finish."))
                return
            }
            requests.remove(oldest)
        }
        val entry = Entry(card.copyJson())
        requests[key] = entry
        scope.launch {
            try {
                val reply = fetch(entry.input)
                if (reply.has("task_id") && reply.str("task_id") != card.id) unconfirmed("the card change")
                if (reply.has("board") && reply.str("board") != board) unconfirmed("the card change")
                val tokens = (reply.opt("est_tokens") as? Number)?.toLong()?.takeIf { it >= 0 }
                val text = if (tokens == null) "No estimate available."
                    else parts("About " + tokens + " tokens", masked(reply.str("complexity")).take(100))
                requests[key] = entry.copy(result = text)
            } catch (cancelled: CancellationException) {
                requests.remove(key)
                throw cancelled
            } catch (error: Exception) {
                requests[key] = entry.copy(result = "", failed = true)
                onFailure(error)
            }
        }
    }
}
