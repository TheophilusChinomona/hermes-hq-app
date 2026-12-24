package com.hqbot.android.stepshots

import com.hqbot.android.HqApi
import com.hqbot.android.GatewayError
import java.io.FileNotFoundException
import java.net.URLEncoder
import java.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

internal const val MAX_BYTES = 8 * 1024 * 1024
internal const val MAX_PIXELS = 4 * 1024 * 1024
private val readSlot = Semaphore(1)
private val gone = Regex("""(?i)^(?:HTTP(?:/\d(?:\.\d)?)?\s+)?(?:404|410)(?:$|[\s:])""")

// The HTTP transport provides a code and user-safe copy. Only fall back to text on older
// adapters without a code. Never surface a raw transport message, which may include a URL.
internal fun missingImage(error: Exception): Boolean = when {
    error is GatewayError && error.code != 0 -> error.code == 404 || error.code == 410
    error is FileNotFoundException -> true
    else -> gone.containsMatchIn(error.message?.take(64)?.trimStart().orEmpty())
}

private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
private val png = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)

internal fun imageMime(bytes: ByteArray): String? {
    if (bytes.size !in 12..MAX_BYTES) return null
    return when {
        png.indices.all { bytes[it] == png[it] } -> "image/png"
        bytes[0] == (-1).toByte() && bytes[1] == (-40).toByte() && bytes[2] == (-1).toByte() -> "image/jpeg"
        String(bytes, 0, 4, Charsets.US_ASCII) == "RIFF" &&
            String(bytes, 8, 4, Charsets.US_ASCII) == "WEBP" -> "image/webp"
        else -> null
    }
}

/** Validate the original bounds before pixel allocation. Account for partial rows and columns. */
internal fun sampleSize(width: Int, height: Int): Int? {
    if (width !in 1..16_384 || height !in 1..16_384 || width.toLong() * height > 64L * 1024 * 1024) return null
    var sample = 1
    while (true) {
        val w = (width + sample - 1) / sample
        val h = (height + sample - 1) / sample
        if (w <= 4096 && h <= 4096 && w * h <= MAX_PIXELS) return sample
        sample *= 2
    }
}

internal sealed interface StepRead<out T> {
    class Shown<T>(val picture: T) : StepRead<T>
    data object Expired : StepRead<Nothing>
    data object Stale : StepRead<Nothing>
    data object Failed : StepRead<Nothing>
    data object Unreadable : StepRead<Nothing>
}

/**
 * Entry only from a user's Open, Retry, Older or Newer action. [current] runs on the caller's
 * dispatcher and must include the foreground, authorization and exact selected-reference checks.
 * One slot also bounds overlap if a dismissed viewer still has a native decoder finishing.
 */
internal suspend fun <T : Any> StepImage.read(
    api: HqApi,
    sessionId: String,
    runtimeId: String,
    current: () -> Boolean,
    decode: (ByteArray, String) -> T?,
    demoPicture: (StepSource.Example) -> T,
): StepRead<T> = readSlot.withPermit {
    val proof = source ?: return@withPermit StepRead.Stale
    fun allowed() = source === proof && owner.matches(api, sessionId, runtimeId) && current()
    currentCoroutineContext().ensureActive()
    if (!allowed()) return@withPermit StepRead.Stale
    if (proof === StepSource.Expired) return@withPermit StepRead.Expired
    if (owner.demo != (proof is StepSource.Example)) return@withPermit StepRead.Stale

    val bytes = if (proof is StepSource.File) {
        if (!screenshotFile(proof.path, owner.profile, toolName)) return@withPermit StepRead.Stale
        val route = "/api/fs/download?path=" + encode(proof.path) + "&session_id=" + encode(sessionId)
        try {
            withTimeoutOrNull(25_000) {
                if (!allowed()) return@withTimeoutOrNull null
                withContext(Dispatchers.IO) {
                    ensureActive()
                    if (source === proof && owner.matches(api, sessionId, runtimeId)) {
                        api.downloadBounded(route, profile = owner.profile, limit = MAX_BYTES)
                    } else null
                }
            }
        } catch (_: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            null
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            currentCoroutineContext().ensureActive()
            if (!allowed()) return@withPermit StepRead.Stale
            if (error is com.hqbot.android.DownloadTooLarge) return@withPermit StepRead.Unreadable
            if (missingImage(error)) {
                expire(proof)
                return@withPermit StepRead.Expired
            }
            null
        } catch (_: OutOfMemoryError) {
            return@withPermit StepRead.Unreadable
        }
    } else null

    currentCoroutineContext().ensureActive()
    if (!allowed()) return@withPermit StepRead.Stale
    if (proof is StepSource.File && bytes == null) return@withPermit StepRead.Failed
    val picture = try {
        withContext(Dispatchers.Default) {
            if (proof is StepSource.Example) return@withContext demoPicture(proof)
            val declared = if (proof is StepSource.Inline) inlineMime(proof.data) ?: return@withContext null else null
            val data = if (proof is StepSource.Inline) {
                Base64.getDecoder().decode(proof.data.substringAfter(','))
            } else bytes ?: return@withContext null
            val mime = imageMime(data) ?: return@withContext null
            if (declared != null && mime != declared) return@withContext null
            ensureActive()
            decode(data, mime)
        }
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (_: Exception) {
        null
    } catch (_: OutOfMemoryError) {
        null
    }
    currentCoroutineContext().ensureActive()
    when {
        !allowed() -> StepRead.Stale
        picture == null -> StepRead.Unreadable
        else -> StepRead.Shown(picture)
    }
}
