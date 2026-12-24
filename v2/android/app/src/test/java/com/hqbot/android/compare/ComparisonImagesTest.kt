package com.hqbot.android.compare

import com.hqbot.android.weblinks.PreviewRefused
import com.hqbot.android.weblinks.WebLinkPolicy
import com.hqbot.android.weblinks.WebLinkTransport
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ComparisonImagesTest {
    private val first = "https://example.com/art/birch/side.png"
    private val second = "https://images.example.org/blue.jpg"

    @Test fun titleAndImageReadsNeverSubstituteForOneAnother() {
        assertNull(WebLinkPolicy.metadataUrl(first))
        assertEquals(first.toHttpUrl(), WebLinkPolicy.photoUrl(first))
        assertNull(WebLinkPolicy.photoUrl("https://example.org/store"))
        assertNull(WebLinkPolicy.photoUrl("https://example.org/file.svg"))
        for (suffix in listOf("jpg", "jpeg", "WEBP", "png")) {
            val link = "https://images.example.org/art/folio." + suffix
            assertEquals(link.toHttpUrl(), WebLinkPolicy.photoUrl(link))
        }
    }

    @Test fun sensitiveLocalOrGatewayAddressesAreExcluded() {
        for (url in listOf(first + "?key=demo", first + "#section", first.replace("https:", "http:"),
            first.replace("art", "profile/login"), first.replace("example.com", "127.0.0.1"),
            first.replace("example.com", "device.local"), first.replace("example.com", "chat@site.org"),
            first.replace("birch", "%2e%2e"), first.replace("birch", ".private"),
            first.replace("example.com", "example.com:8443"))) {
            assertNull(url, WebLinkPolicy.photoUrl(url))
        }
        assertNull(WebLinkPolicy.photoUrl(second, setOf("example.org")))
    }

    @Test fun onlyTheSelectedOptionCanSupplyPhotoKeysInDisplayOrder() {
        val images = ComparisonImages()
        val call = JSONObject("""{"id":"lamp","name":"show_products","args":{"products":[
            {"title":"Birch","store":"Studio","url":"https://example.com/lamp","image":"$first",
             "images":["$first","$second","$second?key=demo"]},
            {"title":"Pine","store":"Studio","url":"https://example.com/pine","image":"https://example.org/pine.png"}
        ]}}""")
        val card = requireNotNull(parseComparisonCard("assistant", "one", call, photos = images))
        val keys = card.content.items.first().photos
        assertEquals(listOf(first, second), images.plan(keys, emptySet()).map { it.toString() })
        assertEquals(listOf(first.toHttpUrl()), images.plan(keys, setOf("example.org")))
        assertTrue(images.plan(listOf("unknown"), emptySet()).isEmpty())
        assertFalse(images.toString().contains("example"))
        assertFalse(card.toString().contains("example"))
    }

    @Test fun maliciousKeySubstitutionOrDuplicateSourcesCannotAddPhotos() {
        val images = ComparisonImages()
        val key = requireNotNull(comparisonPhotoKey(first))
        images.add(key, second)
        assertTrue(images.plan(listOf(key), emptySet()).isEmpty())
        images.add(key, first)
        assertEquals(listOf(first.toHttpUrl()), images.plan(List(50) { key }, emptySet()))
    }

    private fun result(code: Int = 200, bytes: ByteArray = byteArrayOf(1, 2, 3)) =
        Response.Builder().code(code).protocol(Protocol.HTTP_1_1).message("Fixture")
            .request(WebLinkTransport.pageRequest(first.toHttpUrl()))
            .header("Content-Type", "image/png").body(bytes.toResponseBody())
    private fun read(builder: Response.Builder) = builder.build().use { WebLinkTransport.readPhoto(it) }

    @Test fun onlyUnambiguousStaticImagesAreRead() {
        assertArrayEquals(byteArrayOf(1, 2, 3), read(result()))
        for (response in listOf(result(302).header("Location", second), result(206),
            result().addHeader("Content-Type", "image/webp"), result().header("Content-Type", "image/svg+xml"),
            result().header("Content-Type", "text/html"), result().header("Content-Disposition", "attachment"),
            result().header("Content-Encoding", "gzip"), result(bytes = ByteArray(0)))) {
            assertThrows(PreviewRefused::class.java) { read(response) }
        }
    }

    @Test fun responseCeilingIsInclusiveAndEnforcedBeforeDecoding() {
        val limit = WebLinkTransport.photoLimit
        assertEquals(limit, read(result(bytes = ByteArray(limit))).size)
        assertThrows(PreviewRefused::class.java) { read(result(bytes = ByteArray(limit + 1))) }
    }
}
