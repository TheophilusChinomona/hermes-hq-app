package com.hqbot.android.work

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** A read subscription for the selected board, independent of the editor's
 * composition. Old requests can finish, but can only update their retired load. */
internal class BoardSelection<T : Any>(
    private val scope: CoroutineScope,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val read: suspend (String?) -> T,
) {
    var slug by mutableStateOf<String?>(null)
        private set
    var load by mutableStateOf(WorkLoad<T>())
        private set
    private var reader: Job? = null

    fun select(next: String?, force: Boolean = false): Boolean {
        if (!force && slug == next && reader?.isActive == true) return false
        reader?.cancel()
        val active = WorkLoad<T>()
        slug = next
        load = active
        val request: suspend () -> T = { read(next) }
        reader = scope.launch { active.observe(dispatcher = dispatcher) { request } }
        return true
    }

    fun close() {
        reader?.cancel()
        reader = null
    }
}
