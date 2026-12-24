package com.hqbot.android.groups

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.media.ExifInterface
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val PHOTO_ERROR = "Choose a readable image up to 16 MB."
private const val MAX_PICKED_BYTES = 16 * 1024 * 1024

private fun decodePhoto(bytes: ByteArray, edge: Int): Bitmap {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    requireGroup(options.outWidth in 1..32768 && options.outHeight in 1..32768, PHOTO_ERROR)
    options.inJustDecodeBounds = false
    while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize.coerceAtLeast(1) > edge) {
        options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: refuse(PHOTO_ERROR)
}

@Composable
internal fun rememberGroupImage(url: String): ImageBitmap? {
    val image by produceState<ImageBitmap?>(null, url) {
        value = null
        if (url.roomPicture()) value = withContext(Dispatchers.Default) {
            runCatching { decodePhoto(Base64.getDecoder().decode(url.substringAfter(',')), 384).asImageBitmap() }.getOrNull()
        }
    }
    return image
}

@Composable
internal fun RoomPhoto(image: ImageBitmap) {
    Image(image, null, modifier = Modifier.size(46.dp).clip(CircleShape), contentScale = ContentScale.Crop)
}

// Android's photo picker grants access to one selected URI. Keep neither the URI nor metadata.
// Only the freshly encoded square can reach the versioned room mirror, after the user saves.
private fun pickedPhoto(resolver: ContentResolver, uri: Uri): Bitmap {
    requireGroup(uri.scheme == ContentResolver.SCHEME_CONTENT, PHOTO_ERROR)
    val bytes = resolver.openInputStream(uri)?.use { input ->
        val result = ByteArrayOutputStream()
        val buffer = ByteArray(32 * 1024)
        while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            requireGroup(n > 0 && result.size() + n <= MAX_PICKED_BYTES, PHOTO_ERROR)
            result.write(buffer, 0, n)
        }
        result.toByteArray()
    } ?: refuse(PHOTO_ERROR)
    val orientation = runCatching {
        ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
    }.getOrDefault(1)
    val bitmap = decodePhoto(bytes, 1024)
    val edge = minOf(bitmap.width, bitmap.height)
    val transform = Matrix().apply {
        when (orientation) {
            2 -> setScale(-1f, 1f)
            3 -> setRotate(180f)
            4 -> setScale(1f, -1f)
            5 -> { setRotate(90f); postScale(-1f, 1f) }
            6 -> setRotate(90f)
            7 -> { setRotate(-90f); postScale(-1f, 1f) }
            8 -> setRotate(-90f)
        }
    }
    return Bitmap.createBitmap(bitmap, (bitmap.width - edge) / 2, (bitmap.height - edge) / 2, edge, edge, transform, true)
}

// Demo never opens a picker or reads a file. It offers one fictional studio print.
private fun samplePhoto() = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888).also {
    val canvas = Canvas(it)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    canvas.drawColor(Color.rgb(31, 68, 89))
    paint.color = Color.rgb(255, 213, 143)
    canvas.drawCircle(155f, 98f, 57f, paint)
    paint.color = Color.rgb(86, 162, 158)
    canvas.drawCircle(63f, 263f, 151f, paint)
    paint.color = Color.rgb(203, 111, 73)
    canvas.drawCircle(232f, 248f, 124f, paint)
}

private fun encodePhoto(input: Bitmap): String {
    for (edge in intArrayOf(256, 192, 144, 112, 80)) {
        val pixels = Bitmap.createScaledBitmap(input, edge, edge, true)
        for (quality in intArrayOf(80, 64, 48)) {
            val out = ByteArrayOutputStream()
            requireGroup(pixels.compress(Bitmap.CompressFormat.JPEG, quality, out), PHOTO_ERROR)
            val url = "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(out.toByteArray())
            if (url.length <= MAX_PICTURE) return url
        }
    }
    refuse("Choose a smaller group photo.")
}

@Composable
internal fun RoomPhotoPicker(h: GroupHub, room: GroupRoom, busy: Boolean, preparing: (Boolean) -> Unit, save: (String?) -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var issue by remember { mutableStateOf("") }
    fun prepare(photo: () -> Bitmap) {
        issue = ""
        preparing(true)
        scope.launch {
            try {
                save(withContext(Dispatchers.IO) { encodePhoto(photo()) })
            } catch (e: Exception) {
                issue = e.groupWords(PHOTO_ERROR)
            } finally {
                preparing(false)
            }
        }
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        GroupPortrait(room)
        if (h.demo) TextButton(onClick = { prepare(::samplePhoto) }, enabled = !busy && !h.busy) { Text("Use sample photo") }
        else {
            val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
                if (uri != null) prepare { pickedPhoto(context.contentResolver, uri) }
            }
            TextButton(onClick = {
                try {
                    picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                } catch (_: android.content.ActivityNotFoundException) {
                    issue = "A photo picker isn’t available on this device."
                }
            }, enabled = !busy && !h.busy) { Text("Choose photo") }
        }
    }
    if (room.picture != null) TextButton(onClick = { save(null) }, enabled = !busy && !h.busy) { Text("Remove photo") }
    if (busy) Detail("Preparing photo…")
    if (issue.isNotBlank()) Detail(issue, danger = true)
}
