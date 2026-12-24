package com.hqbot.android.compare

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.weblinks.WebLinkTransport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl

internal class PhotoReview(
    val sources: ComparisonImages,
    val excluded: Set<String>,
    val current: () -> Boolean,
)

internal val LocalPhotoReview = staticCompositionLocalOf<PhotoReview?> { null }

internal fun interface ComparisonPhotoSource {
    suspend fun load(url: HttpUrl): ByteArray
}

private val network by lazy { WebLinkTransport() }
internal val LocalComparisonPhotoSource = staticCompositionLocalOf {
    ComparisonPhotoSource { url -> network.photo(url) }
}

internal fun decodeComparisonPhoto(bytes: ByteArray): ImageBitmap? {
    if (bytes.size !in 1..WebLinkTransport.photoLimit) return null
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    if (options.outMimeType !in setOf("image/jpeg", "image/webp", "image/png") ||
        options.outWidth !in 1..8192 || options.outHeight !in 1..8192 ||
        options.outWidth.toLong() * options.outHeight > 20_000_000L) return null
    // At most 768 × 768 ARGB pixels per retained image. Decode one at a time.
    while (maxOf(options.outWidth, options.outHeight) > 768 * options.inSampleSize.coerceAtLeast(1)) {
        options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    }
    options.inJustDecodeBounds = false
    options.inPreferredConfig = Bitmap.Config.ARGB_8888
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.asImageBitmap()
}

/** A decision belongs to one visible detail. Closing it or changing owners cancels active reads. */
@Composable
internal fun ComparisonPhotoGallery(item: Choice) {
    val review = LocalPhotoReview.current ?: return
    if (!review.current()) return
    val urls = remember(review, item.photos) { review.sources.plan(item.photos, review.excluded) }
    if (urls.isEmpty()) return
    key(review, item.id, urls) {
        val source = LocalComparisonPhotoSource.current
        var consent by remember { mutableStateOf(false) }
        var loading by remember { mutableStateOf(false) }
        var results by remember { mutableStateOf<List<Artwork>?>(null) }
        val photos = results.orEmpty()
        if (photos.isNotEmpty()) Gallery(item, photos)
        if (loading) {
            LaunchedEffect(source) {
                val loaded = mutableListOf<Artwork>()
                for (url in urls) {
                    ensureActive()
                    if (!review.current()) return@LaunchedEffect
                    val image = try {
                        val bytes = source.load(url)
                        withContext(Dispatchers.Default) { decodeComparisonPhoto(bytes) }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        null
                    }
                    if (image != null) loaded.add(Artwork.Local(image))
                }
                ensureActive()
                if (review.current()) results = loaded
                loading = false
            }
            LinearProgressIndicator(Modifier.fillMaxWidth())
            TextButton(onClick = { loading = false }, modifier = Modifier.testTag("comparison.photos.cancel")) {
                Text("Stop loading photos")
            }
        } else {
            if (results != null && photos.size < urls.size) {
                Secondary(if (photos.isEmpty()) "Photos unavailable." else "Some photos were unavailable.", announce = true)
            }
            if (photos.size < urls.size) {
                OutlinedButton(
                    onClick = { consent = true },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("comparison.photos"),
                ) { Text(if (results == null) "Load photos" else "Try photos again") }
            }
        }
        if (consent) {
            val hosts = urls.map { it.host }.distinct()
            AlertDialog(
                onDismissRequest = { consent = false },
                title = { Text("Load photos for this item?") },
                text = {
                    Column(Modifier.verticalScroll(androidx.compose.foundation.rememberScrollState())) {
                        Text("These sites will see your IP address and the images requested. HQ leaves out your sign-in and keeps the photos in this view.")
                        Spacer(Modifier.height(12.dp))
                        hosts.forEach { Text(it, style = MaterialTheme.typography.bodyMedium) }
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        consent = false
                        if (review.current()) loading = true
                    }, modifier = Modifier.testTag("comparison.photos.confirm")) { Text("Load once") }
                },
                dismissButton = { TextButton(onClick = { consent = false }) { Text("Cancel") } },
            )
        }
    }
}
