package com.hqbot.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic images only. Real pickers, the camera and the user's photo library are never opened. */
@RunWith(AndroidJUnit4::class)
class PhotoImportTest {
    private fun png(transparent: Boolean) = ByteArrayOutputStream().use { output ->
        val bitmap = Bitmap.createBitmap(320, 240, Bitmap.Config.ARGB_8888)
        try {
            bitmap.eraseColor(0xff71b2e5.toInt())
            if (transparent) bitmap.setPixel(92, 122, 0)
            assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
            output.toByteArray()
        } finally { bitmap.recycle() }
    }

    @Test fun orientationAppliedMetadataRemovedAndLongSideLimited() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val file = File.createTempFile("fictional-", ".jpg", context.cacheDir)
        try {
            val bitmap = Bitmap.createBitmap(4096, 1024, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(0xff217398.toInt())
            file.outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) }
            bitmap.recycle()
            ExifInterface(file.path).apply {
                setAttribute(ExifInterface.TAG_ORIENTATION, "6")
                setAttribute(ExifInterface.TAG_MAKE, "Fictional HQ Camera")
                setAttribute(ExifInterface.TAG_GPS_LATITUDE, "1/1,1/1,1/1")
                setAttribute(ExifInterface.TAG_GPS_LATITUDE_REF, "N")
                saveAttributes()
            }
            val copy = normalizePhoto("Poster.jpg", "image/jpeg", 8 * FILE_MB) { file.inputStream() }!!
            assertEquals("image/jpeg", copy.mime)
            assertEquals("Poster.jpg", copy.name)
            val metadata = copy.open().use { ExifInterface(it) }
            assertNull(metadata.getAttribute(ExifInterface.TAG_MAKE))
            assertNull(metadata.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
            assertEquals("Fictional HQ Camera", ExifInterface(file.path).getAttribute(ExifInterface.TAG_MAKE))
            val decoded = copy.open().use { BitmapFactory.decodeStream(it) }!!
            assertEquals(768, decoded.width)
            assertEquals(3072, decoded.height)
            decoded.recycle()
        } finally { file.delete() }
    }

    @Test fun importsOnceAndOnlyKeepsThePreparedCopy() = runBlocking {
        val records = mutableMapOf<String, JSONObject>()
        val storage = object : LocalStore {
            override fun read(key: String) = records[key]
            override fun write(key: String, data: JSONObject) { records[key] = data }
            override fun remove(key: String) { records.remove(key) }
            override fun removeHistory(account: String, legacy: Collection<String>) = Unit
            override fun removeAccount(account: String) = Unit
        }
        val store = AttachmentStore(storage, "fixture")
        for (transparent in listOf(true, false)) {
            val bytes = png(transparent)
            var reads = 0
            val source = AttachmentSource("Plan.png", "image/png", imported = true) { reads++; bytes.inputStream() }
            val file = store.stage(source, FILE_MB)
            assertEquals(1, reads)
            assertEquals(if (transparent) "image/png" else "image/jpeg", file.mime)
            assertEquals(if (transparent) "Plan.png" else "Plan.jpg", file.name)
            val copy = store.read(file)
            val decoded = BitmapFactory.decodeByteArray(copy, 0, copy.size)!!
            assertEquals(if (transparent) 0 else 255, decoded.getPixel(92, 122) ushr 24)
            decoded.recycle()
            store.forget(file)
            assertTrue(records.isEmpty())
        }
        val badPhoto = AttachmentSource("Unreadable.jpg", "image/jpeg", imported = true) { byteArrayOf(4, 5, 6).inputStream() }
        assertTrue(runCatching { store.stage(badPhoto, FILE_MB) }.exceptionOrNull() is GatewayError)
        assertTrue(records.isEmpty())
        val document = "Fictional document".toByteArray()
        val text = store.stage(AttachmentSource("Example.txt", "text/plain", true) { document.inputStream() }, FILE_MB)
        assertArrayEquals(document, store.read(text))
        store.forget(text)
        assertTrue(records.isEmpty())
    }

    @Test fun multiFrameGifRemainsAnimated() = runBlocking {
        val single = Base64.getDecoder().decode("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==")
        val image = single.indexOf(0x2c.toByte())
        val double = single.copyOf(single.size - 1) + single.copyOfRange(image, single.size)
        assertFalse(animatedGif(single.inputStream()))
        assertTrue(animatedGif(double.inputStream()))
        assertNull(normalizePhoto("Studio.gif", "image/gif", FILE_MB) { double.inputStream() })
    }
}
