package com.hqbot.android.scan

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.Result
import com.google.zxing.ResultMetadataType
import com.google.zxing.ResultPoint
import com.google.zxing.qrcode.QRCodeWriter
import java.util.concurrent.CancellationException
import org.junit.Assert.*
import org.junit.Test

class QrDecoderTest {
    private val edge = 224
    private val sample = "hermes://connect?url=https%3A%2F%2Fstudio.example.test"

    private fun matrix(
        value: String, rotate: Boolean = false, invert: Boolean = false, charset: String = "UTF-8"
    ): ByteArray {
        val bits = QRCodeWriter().encode(
            value, BarcodeFormat.QR_CODE, edge, edge,
            mapOf(EncodeHintType.CHARACTER_SET to charset, EncodeHintType.MARGIN to 4)
        )
        val pixels = ByteArray(edge * edge)
        for (y in 0 until edge) for (x in 0 until edge) {
            val index = if (rotate) x * edge + edge - 1 - y else y * edge + x
            pixels[index] = if (bits[x, y] != invert) 0 else -1
        }
        return pixels
    }

    private fun result(value: String) = Result(value, byteArrayOf(), emptyArray<ResultPoint>(), BarcodeFormat.QR_CODE)

    @Test fun readsUprightRotatedAndInvertedFictionalMatricesWithoutNormalizingTheText() {
        for (value in listOf(sample, "  Sky · 雲 🌤  ", "0123456789")) {
            for (rotate in listOf(false, true)) for (invert in listOf(false, true)) {
                val found = decodeQr(matrix(value, rotate, invert), edge, edge)
                assertTrue(found is QrRead.Code)
                assertEquals(value, (found as QrRead.Code).text)
                assertFalse(found.toString().contains(value))
            }
        }
    }

    @Test fun twoCodesAreAmbiguousEvenIfTheirPayloadsMatch() {
        val first = matrix(sample)
        for (second in listOf(first, matrix("fictional second code"), matrix(sample, invert = true))) {
            val both = ByteArray(edge * edge * 2)
            for (y in 0 until edge) {
                first.copyInto(both, y * edge * 2, y * edge, (y + 1) * edge)
                second.copyInto(both, y * edge * 2 + edge, y * edge, (y + 1) * edge)
            }
            assertSame(QrRead.Multiple, decodeQr(both, edge * 2, edge))
        }
    }

    @Test fun rejectsBlankNonUtf8MalformedAndMultipartResults() {
        assertSame(QrRead.Invalid, decodeQr(matrix("    "), edge, edge))
        assertSame(QrRead.Invalid, decodeQr(matrix("café", charset = "ISO-8859-1"), edge, edge))
        val malformed = result("a\uFFFD")
        malformed.putMetadata(ResultMetadataType.BYTE_SEGMENTS, listOf(byteArrayOf(97, -61)))
        assertSame(QrRead.Invalid, checkedQr(malformed))
        val changed = result("different")
        changed.putMetadata(ResultMetadataType.BYTE_SEGMENTS, listOf("test".toByteArray()))
        assertSame(QrRead.Invalid, checkedQr(changed))
        for (key in listOf(ResultMetadataType.STRUCTURED_APPEND_SEQUENCE, ResultMetadataType.STRUCTURED_APPEND_PARITY)) {
            val part = result("part")
            part.putMetadata(key, 1)
            assertSame(QrRead.Invalid, checkedQr(part))
        }
    }

    @Test fun sizeAndCharacterChecksApplyBeforeHostValidation() {
        assertTrue(validQrText("x".repeat(16_384)))
        assertFalse(validQrText("x".repeat(16_385)))
        assertFalse(validQrText(""))
        assertFalse(validQrText(" \t\r\n\u2003"))
        assertFalse(validQrText("\uD800"))
        assertSame(QrRead.Missing, decodeQr(ByteArray(48 * 48), 48, 48))
        assertSame(QrRead.Unreadable, decodeQr(ByteArray(15), 4, 4))
        assertSame(QrRead.Unreadable, decodeQr(ByteArray(0), 0, 0))
        assertSame(QrRead.Unreadable, decodeQr(ByteArray(0), Int.MAX_VALUE, Int.MAX_VALUE))
    }

    @Test(expected = CancellationException::class)
    fun cancellationDuringPatternSearchStopsBeforeReturningAnyText() {
        var checks = 0
        decodeQr(matrix(sample), edge, edge) {
            if (++checks == 2) throw CancellationException()
        }
    }
}
