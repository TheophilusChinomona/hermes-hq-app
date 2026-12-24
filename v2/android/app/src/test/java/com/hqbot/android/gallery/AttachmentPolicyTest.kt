package com.hqbot.android.gallery

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AttachmentPolicyTest {
    @Test
    fun aNameIsOnlyALabelAndCannotChooseTheDecoder() {
        val bytes = "%PDF-1.7\nFictional workbook".toByteArray()
        val file = inspectAttachment("../River\\blue\u202E.jpg", "image/jpeg", bytes)
        assertEquals("blue_.jpg", file.name)
        assertEquals(FileKind.Pdf, file.kind)
        assertEquals("application/pdf", file.mime)
        assertEquals("image/jpeg", file.reportedType)
        assertNull(inspectAttachment("map", "image/jpeg\npretend", bytes).reportedType)
        assertEquals("blue_.jpg.pdf", file.exportName)
        assertEquals("Attachment", displayFilename("../.."))
        assertEquals("field_notes_.txt", displayFilename("field\nnotes?.txt"))
        val long = displayFilename("x".repeat(600) + ".webp")
        assertTrue(long.length <= 72)
        assertTrue(long.endsWith(".webp"))
    }

    @Test
    fun missingTilesCanUseHintsButBytesNeedAnAllowedContainer() {
        assertEquals(FileKind.Photo, inspectAttachment("blue.png", "", null).kind)
        assertEquals(FileKind.Audio, inspectAttachment("breeze", "audio/ogg", null).kind)
        val playlist = "#EXTM3U\nhttps://example.invalid/music.mp3".toByteArray()
        val disguised = inspectAttachment("breeze.mp3", "audio/mpeg", playlist)
        assertEquals(FileKind.File, disguised.kind)
        assertFalse(disguised.canPreview)
        assertEquals("application/octet-stream", disguised.mime)
        assertTrue(disguised.exportName.endsWith(".bin"))
        val malformed = inspectAttachment("cover.png", "image/png", byteArrayOf(0x7f, 1, 2))
        assertFalse(malformed.canPreview)
        assertEquals(FileKind.File, inspectAttachment("bad.pdf", "application/pdf", "book".toByteArray()).kind)
    }

    @Test
    fun realContainersOverrideConflictingHintsAndHaveSafeNames() {
        val jpeg = inspectAttachment("Lake.bin", "", byteArrayOf(-1, -40, -1, 0))
        assertEquals(FileKind.Photo, jpeg.kind)
        assertEquals("Lake.bin.jpg", jpeg.exportName)
        assertEquals("Lake-marked.png", jpeg.markedName)
        val webp = inspectAttachment("Lake", "video/mp4", "RIFF....WEBPVP8 ".toByteArray())
        assertEquals("image/webp", webp.mime)
        val heic = inspectAttachment("Lake", "application/octet-stream", "....ftypheic".toByteArray())
        assertEquals("image/heic", heic.mime)
        val mp4 = "....ftypisom".toByteArray()
        assertEquals(FileKind.Audio, inspectAttachment("Bells.m4a", "audio/mp4", mp4).kind)
        assertEquals(FileKind.Video, inspectAttachment("Bells.mp4", "video/mp4", mp4).kind)
        assertEquals("audio/wav", inspectAttachment("Bells", "", "RIFF....WAVE".toByteArray()).mime)
        assertEquals(FileKind.Audio, inspectAttachment("Bells", "", "OggS".toByteArray()).kind)
    }

    @Test
    fun activeTextIsInertAndExplicitlyExportedAsText() {
        val markup = "<h1>Bluebird</h1>\n<script>sample()</script>"
        val file = inspectAttachment("bird.html", "text/html; charset=utf-8", markup.toByteArray())
        assertEquals(FileKind.Text, file.kind)
        assertEquals("text/plain", file.mime)
        assertEquals("bird.html.txt", file.exportName)
        assertEquals(markup, textSnippet(markup.toByteArray())?.chunks?.joinToString("\n"))
    }

    @Test
    fun previewAndSaveLimitsAreIndependentAndInclusive() {
        val file = inspectAttachment("map.pdf", "", "%PDF-1.4".toByteArray())
        assertTrue(file.copy(bytes = FileKind.Pdf.previewLimit).canPreview)
        val large = file.copy(bytes = FileKind.Pdf.previewLimit + 1)
        assertFalse(large.canPreview)
        assertTrue(large.canSave)
        assertTrue(file.copy(bytes = MAX_ATTACHMENT_BYTES).canSave)
        assertFalse(file.copy(bytes = MAX_ATTACHMENT_BYTES + 1).canSave)
        assertFalse(file.copy(bytes = 0).canPreview)
    }

    @Test
    fun automaticTilesAndFullPreviewsHaveSeparateBudgets() {
        val pdf = inspectAttachment("lighthouse.pdf", "", "%PDF-1.4".toByteArray())
        assertTrue(pdf.copy(bytes = 4 * MIB).canThumbnail)
        assertFalse(pdf.copy(bytes = 4 * MIB + 1).canThumbnail)
        assertTrue(pdf.copy(bytes = 4 * MIB + 1).canPreview)
        assertFalse(pdf.copy(kind = FileKind.Audio).canThumbnail)
        assertFalse(pdf.copy(bytes = 0).canThumbnail)
    }

    @Test
    fun nativeWorkingBuffersHaveSourceLimitsBeforeDownsampling() {
        assertNull(photoTarget(5000, 4000, "image/gif", 256, 256 * 256))
        assertNull(photoTarget(8000, 6000, "image/png", 256, 256 * 256))
        assertNotNull(photoTarget(8000, 6000, "image/jpeg", 256, 256 * 256))
        assertNull(photoTarget(9000, 8000, "image/jpeg", 256, 256 * 256))
        assertTrue(mediaSizeAllowed(2160, 3840))
        assertFalse(mediaSizeAllowed(4096, 4096))
        assertFalse(mediaSizeAllowed(0, 1280))
        assertFalse(mediaSizeAllowed(Int.MAX_VALUE, Int.MAX_VALUE))
        assertEquals(PixelSize(1, 1), boundedSize(1, 100, 10, 1))
    }

    @Test
    fun dimensionsAreCheckedBeforeAllocationAndLegacySamplingRoundsUp() {
        assertNull(boundedSize(0, 4, 1024, MIB))
        assertNull(boundedSize(-1, 4, 1024, MIB))
        assertNull(boundedSize(Int.MAX_VALUE, Int.MAX_VALUE, 1024, MIB))
        assertNull(boundedSize(32_768, 32_768, 1024, MIB))
        val photo = requireNotNull(boundedSize(8000, 6000, 4096, MAX_PHOTO_PIXELS))
        assertTrue(photo.width <= 4096)
        assertTrue(photo.width * photo.height <= MAX_PHOTO_PIXELS)
        assertEquals(4f / 3f, photo.width.toFloat() / photo.height, .002f)
        assertEquals(PixelSize(100, 50), boundedSize(100, 50, 200, MIB))
        assertEquals(PixelSize(200, 100), boundedSize(100, 50, 200, MIB, upscale = true))
        assertEquals(8, sampleSize(6001, 4001, PixelSize(1000, 800)))
        assertEquals(1, sampleSize(18, 11, PixelSize(18, 11)))
    }

    @Test
    fun textHandlesBomsAndRejectsBinaryOrMalformedData() {
        val text = "\uFEFFMira\r\nLake\rBlue"
        for (charset in listOf(Charsets.UTF_8, Charsets.UTF_16LE, Charsets.UTF_16BE)) {
            val result = requireNotNull(textSnippet(text.toByteArray(charset)))
            assertEquals(listOf("Mira", "Lake", "Blue"), result.chunks)
            assertFalse(result.truncated)
        }
        assertNull(textSnippet(byteArrayOf(65, 0, 66)))
        assertNull(textSnippet(byteArrayOf(65, 1, 66)))
        assertNull(textSnippet(byteArrayOf(65, -30, -126)))
        assertNotNull(textSnippet(byteArrayOf()))
    }

    @Test
    fun textLimitsDoNotSplitMultibyteCharactersOrLayoutHugeParagraphs() {
        val prefix = "h".repeat(MAX_TEXT_BYTES - 1)
        val result = requireNotNull(textSnippet((prefix + "🌊Bay").toByteArray()))
        assertTrue(result.truncated)
        assertEquals(prefix, result.chunks.joinToString(""))
        assertTrue(result.chunks.all { it.length <= 1024 })
        val many = requireNotNull(textSnippet("bird\n".repeat(1200).toByteArray()))
        assertTrue(many.truncated)
        assertEquals(1000, many.chunks.size)
    }

    @Test
    fun mediaReadBoundsIncludeLargePositionsAndShortTailReads() {
        val bytes = byteArrayOf(10, 11, 12, 13)
        val destination = ByteArray(6)
        assertEquals(2, readAttachment(bytes, 2L, destination, 1, 5))
        assertArrayEquals(byteArrayOf(0, 12, 13, 0, 0, 0), destination)
        assertEquals(-1, readAttachment(bytes, bytes.size.toLong(), destination, 0, 1))
        assertEquals(-1, readAttachment(bytes, Long.MAX_VALUE, destination, 0, 1))
        assertEquals(-1, readAttachment(bytes, -1L, destination, 0, 1))
        assertEquals(-1, readAttachment(bytes, 1L, destination, 1, Int.MAX_VALUE))
        assertEquals(-1, readAttachment(bytes, 0L, destination, Int.MAX_VALUE, 1))
        assertEquals(0, readAttachment(bytes, 4L, destination, 0, 0))
        assertArrayEquals(byteArrayOf(10, 11, 12, 13), bytes)
    }

    @Test
    fun timeAndSizeFormatsPreserveUnits() {
        assertEquals("0:00", playbackTime(-1))
        assertEquals("0:59", playbackTime(59_999))
        assertEquals("3:05", playbackTime(185_000))
        assertEquals("1:05:09", playbackTime(3_909_000))
        assertEquals("1 byte", byteLabel(1))
        assertEquals("1.5 KB", byteLabel(1536))
        assertEquals("2.0 MB", byteLabel(2 * MIB))
    }
}
