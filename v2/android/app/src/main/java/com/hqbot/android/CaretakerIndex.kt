package com.hqbot.android

import com.hqbot.android.clawpages.CaretakerRef
import kotlinx.coroutines.withContext

/** Keep references under the encrypted account folder so removing the gateway erases its index. */
internal class CaretakerIndex(private val disk: LocalStore) {
    private fun path(account: String) = "$account/caretaker-sessions"

    suspend fun recent(account: String) = withContext(storeDispatcher) {
        CaretakerRef.restore(disk.read(path(account)))
    }

    suspend fun remember(account: String, ref: CaretakerRef, current: () -> Boolean): List<CaretakerRef> =
        withContext(storeDispatcher) {
            check(current())
            val next = (listOf(ref) + CaretakerRef.restore(disk.read(path(account)))).distinctBy { it.id }.take(8)
            check(current())
            disk.write(path(account), CaretakerRef.record(next))
            next
        }
}
