package com.hqbot.android.scan

import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.Result
import com.google.zxing.ResultMetadataType
import com.google.zxing.ResultPointCallback
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.multi.qrcode.detector.MultiDetector
import com.google.zxing.qrcode.QRCodeReader
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.util.concurrent.CancellationException

internal sealed interface QrRead {
    // Deliberately no generated toString, copy or component methods for the payload.
    class Code(val text: String) : QrRead
    object Missing : QrRead
    object Invalid : QrRead
    object Multiple : QrRead
    object Unreadable : QrRead
}

internal fun validQrText(text: String): Boolean =
    text.length in 1..16_384 && text.isNotBlank() && Charsets.UTF_8.newEncoder().canEncode(text)

internal fun checkedQr(result: Result): QrRead {
    val metadata = result.resultMetadata.orEmpty()
    val text = result.text ?: return QrRead.Invalid
    if (!validQrText(text) || ResultMetadataType.STRUCTURED_APPEND_SEQUENCE in metadata ||
        ResultMetadataType.STRUCTURED_APPEND_PARITY in metadata
    ) return QrRead.Invalid

    // A charset hint alone doesn't reject malformed input. ZXing may substitute
    // a replacement character, or honor an ECI that changes the decoded text.
    val raw = metadata[ResultMetadataType.BYTE_SEGMENTS]
    if (raw != null) {
        val segments = raw as? Collection<*> ?: return QrRead.Invalid
        var start = 0
        for (segment in segments) {
            if (segment !is ByteArray) return QrRead.Invalid
            val part = try {
                Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(segment)).toString()
            } catch (_: CharacterCodingException) {
                return QrRead.Invalid
            }
            val index = text.indexOf(part, start)
            if (index < 0) return QrRead.Invalid
            start = index + part.length
        }
    }
    return QrRead.Code(text)
}

private class TooManyPatterns : RuntimeException()

private fun readPolarity(source: LuminanceSource, checkActive: () -> Unit): QrRead {
    checkActive()
    val bitmap = BinaryBitmap(HybridBinarizer(source))
    var patterns = 0
    val hints = mapOf(
        DecodeHintType.CHARACTER_SET to "UTF-8",
        DecodeHintType.TRY_HARDER to true,
        // Bound the search for triples on busy or repetitive imagery.
        DecodeHintType.NEED_RESULT_POINT_CALLBACK to ResultPointCallback {
            checkActive()
            if (++patterns > 48) throw TooManyPatterns()
        }
    )
    // QRCodeReader alone may silently choose one code. Count detector hits
    // before decoding so identical codes and structured append aren't merged.
    val count = try {
        MultiDetector(bitmap.blackMatrix).detectMulti(hints).size
    } catch (_: ReaderException) {
        0
    }
    if (count > 1) return QrRead.Multiple
    checkActive()
    patterns = 0
    return try {
        checkedQr(QRCodeReader().decode(bitmap, hints))
    } catch (_: ReaderException) {
        QrRead.Missing
    }
}

internal fun decodeQr(luma: ByteArray, width: Int, height: Int, checkActive: () -> Unit = {}): QrRead {
    if (!boundedPixels(width, height) || luma.size != width * height) return QrRead.Unreadable
    val source = PlanarYUVLuminanceSource(luma, width, height, 0, 0, width, height, false)
    return try {
        val light = readPolarity(source, checkActive)
        if (light === QrRead.Multiple) return light
        val dark = readPolarity(source.invert(), checkActive)
        when {
            light === QrRead.Missing -> dark
            dark === QrRead.Missing -> light
            else -> QrRead.Multiple
        }
    } catch (_: TooManyPatterns) {
        QrRead.Missing
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (_: RuntimeException) {
        QrRead.Unreadable
    }
}
