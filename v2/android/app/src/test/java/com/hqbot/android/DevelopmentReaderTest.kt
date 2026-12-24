package com.hqbot.android

import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test

class DevelopmentReaderTest {
    @Test fun onlyRelativeUrlsOnTheSelectedDevelopmentSite() {
        val url = previewResource("/studio/site?source=sample", 5173)!!
        assertEquals("http://hq-ssh.invalid:5173/studio/site?source=sample", url.toString())
        for (path in listOf("//other", "/../other", "/%2e%2E/", "/%2f%2fother", "/file\r\n", "\\@", "/\\a",
            "https://other.invalid", "/page#anchor", "/a%00", "/path%0D", "/page?x=%0a", "/", "invalid")) {
            if (path == "/") assertNotNull(previewResource(path, 4000))
            else assertNull(path, previewResource(path, 4000))
        }
        for (port in listOf(-1, 0, 80, 443, 1023, 65536)) assertNull(previewResource("/", port))
    }

    @Test fun expiredAndClosedReadersCannotReopen() {
        val client = OkHttpClient.Builder().addInterceptor { error("A retired reader cannot send a request") }.build()
        var now = 0L
        val aged = DevelopmentReader(5173, client, { true }, { now })
        now = 901_000_000_000L
        assertNull(aged.get("/"))
        now = 0
        assertNull(aged.get("/"))
        val done = DevelopmentReader(5173, client, { true })
        done.close()
        assertNull(done.get("/"))
        assertNull(DevelopmentReader(5173, client, { false }).get("/"))
    }
}
