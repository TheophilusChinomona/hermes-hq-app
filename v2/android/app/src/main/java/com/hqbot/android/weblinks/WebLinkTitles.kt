package com.hqbot.android.weblinks

import java.io.IOException
import java.io.InputStream
import java.net.ProtocolException
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import javax.net.ssl.SSLException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import okhttp3.HttpUrl
import org.jsoup.Jsoup

internal sealed interface PreviewResponse {
    class Html(val contentType: String, val bytes: ByteArray) : PreviewResponse
    class Redirect(val location: String) : PreviewResponse
}

internal fun interface PreviewTransport {
    suspend fun read(url: HttpUrl): PreviewResponse
}

/** Never include a URL, a response or a resolver result in an exception message. */
internal class PreviewRefused : IOException()

internal sealed interface TitleResult {
    class Found(val title: String) : TitleResult
    data object Refused : TitleResult
    data object Transient : TitleResult
}

internal object WebLinkTitles {
    const val maxBytes = 256 * 1024
    const val maxRedirects = 5
    private const val maxTitle = 240

    private val headerCharset = Regex("""(?:^|;)\s*charset\s*=\s*["']?([\w-]{1,40})""", RegexOption.IGNORE_CASE)
    private val metaCharset = Regex("""<meta\b[^>]*?\bcharset\s*=\s*["']?([\w-]{1,40})""", RegexOption.IGNORE_CASE)
    private val unusable = Regex(
        """\b(?:access denied|attention required|captcha|error|forbidden|just a moment|request blocked|""" +
            """too many requests|sign[ -]?in|log[ -]?in|unauthorized|authentication required|""" +
            """page not found|bad gateway|session expired|verify you are human|40[0134]|429|50[0234])\b""",
        RegexOption.IGNORE_CASE,
    )
    private val formatting = Regex("""[\p{Cf}\uFE00-\uFE0F]""")
    private val whitespace = Regex("""[\s\p{Cc}\p{Z}]+""")
    private val markup = Regex("""<[^<>]{1,512}>""")

    fun readPrefix(input: InputStream): ByteArray {
        val bytes = ByteArray(maxBytes)
        var n = 0
        while (n < bytes.size) {
            val count = input.read(bytes, n, minOf(8192, bytes.size - n))
            if (count <= 0) break
            n += count
        }
        return if (n == bytes.size) bytes else bytes.copyOf(n)
    }

    fun html(contentType: String): Boolean = when (contentType.substringBefore(';').trim().lowercase()) {
        "text/html", "application/xhtml+xml" -> true
        else -> false
    }

    private fun decode(data: ByteArray, type: String): String {
        val count = minOf(data.size, maxBytes)
        val sniff = String(data, 0, minOf(count, 2048), Charsets.ISO_8859_1)
        val name = (headerCharset.find(type) ?: metaCharset.find(sniff))?.groupValues?.get(1)
        val charset = try {
            if (name == null) Charsets.UTF_8 else Charset.forName(name)
        } catch (_: IllegalArgumentException) {
            Charsets.UTF_8
        }
        return try {
            charset.newDecoder().decode(ByteBuffer.wrap(data, 0, count)).toString()
        } catch (_: CharacterCodingException) {
            if (charset == Charsets.UTF_8) String(data, 0, count, Charsets.ISO_8859_1)
            else String(data, 0, count, Charsets.UTF_8)
        }
    }

    /** Parse bytes in memory. Only direct children of the document head can supply text. */
    fun parse(page: PreviewResponse.Html): String? {
        if (!html(page.contentType) || page.bytes.isEmpty()) return null
        val head = Jsoup.parse(decode(page.bytes, page.contentType)).head().children()
        val title = head.firstOrNull { it.tagName() == "title" }?.text().orEmpty()
        val raw = if (title.isNotBlank()) title else head.firstOrNull {
            val key = it.attr("property").ifBlank { it.attr("name") }
            it.tagName() == "meta" && (key.equals("og:title", true) || key.equals("twitter:title", true)) &&
                it.attr("content").isNotBlank()
        }?.attr("content") ?: return null
        val text = formatting.replace(markup.replace(raw.take(4096), ""), "")
        val clean = whitespace.replace(text, " ").trim()
        if (clean.isEmpty() || unusable.containsMatchIn(clean)) return null
        val end = clean.offsetByCodePoints(0, minOf(maxTitle, clean.codePointCount(0, clean.length)))
        return clean.substring(0, end).trimEnd().ifEmpty { null }
    }

    suspend fun fetch(
        first: HttpUrl,
        excludedHosts: Set<String>,
        transport: PreviewTransport,
    ): TitleResult {
        var url = WebLinkPolicy.metadataUrl(first.toString(), excludedHosts) ?: return TitleResult.Refused
        val visited = HashSet<HttpUrl>()
        return try {
            for (hop in 0..maxRedirects) {
                currentCoroutineContext().ensureActive()
                if (!visited.add(url)) return TitleResult.Refused
                when (val response = transport.read(url)) {
                    is PreviewResponse.Redirect -> {
                        if (hop == maxRedirects) return TitleResult.Refused
                        url = WebLinkPolicy.redirect(url, response.location, excludedHosts) ?: return TitleResult.Refused
                    }
                    is PreviewResponse.Html -> {
                        currentCoroutineContext().ensureActive()
                        val title = parse(response) ?: return TitleResult.Refused
                        return TitleResult.Found(title)
                    }
                }
            }
            TitleResult.Refused
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: IOException) {
            when (failure) {
                is PreviewRefused, is SSLException, is ProtocolException -> TitleResult.Refused
                else -> TitleResult.Transient
            }
        } catch (_: RuntimeException) {
            // A malformed response, unsupported character set or denied network permission leaves the address.
            TitleResult.Refused
        }
    }
}
