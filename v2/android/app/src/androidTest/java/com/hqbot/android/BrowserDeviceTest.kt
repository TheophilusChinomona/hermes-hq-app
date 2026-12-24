package com.hqbot.android

import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewCompat
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class BrowserDeviceTest {
    @Test fun invalidProfileRefusesToLoadInsteadOfFallingBack() {
        val runner = InstrumentationRegistry.getInstrumentation()
        val result = runCatchingOnMain {
            val browser = WebView(runner.targetContext)
            try { assertFalse(BrowserProfiles.bind(browser, "Default")) }
            finally { browser.destroy() }
        }
        result.getOrThrow()
    }

    @Test fun rememberedWebsitePreferencesDoNotCrossIsolatedProfiles() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue("The installed WebView lacks profile support", runCatchingOnMain { BrowserProfiles.supported() }.getOrThrow())
        val a = BrowserProfiles.freshName()
        val b = BrowserProfiles.freshName()
        val address = "https://studio.example.test/"
        runCatchingOnMain {
            val first = WebView(app)
            val second = WebView(app)
            val ordinary = WebView(app)
            try {
                assertTrue(BrowserProfiles.bind(first, a))
                assertTrue(BrowserProfiles.bind(second, b))
                assertFalse(BrowserProfiles.bind(ordinary, null))
                val one = WebViewCompat.getProfile(first)
                val two = WebViewCompat.getProfile(second)
                assertEquals(a, one.name)
                assertEquals(b, two.name)
                assertFalse(one.cookieManager.acceptThirdPartyCookies(first))
                assertFalse(two.cookieManager.acceptThirdPartyCookies(second))
                assertTrue(one.cookieManager.acceptCookie())
                assertTrue(two.cookieManager.acceptCookie())
                one.cookieManager.setCookie(address, "theme=blue; Path=/; Secure")
                assertEquals("theme=blue", one.cookieManager.getCookie(address))
                assertNull(two.cookieManager.getCookie(address))
                first.stopLoading()
                second.stopLoading()
                BrowserProfiles.release(first)
                BrowserProfiles.release(second)
                assertTrue(BrowserProfiles.bind(ordinary, null))
                assertFalse(BrowserProfiles.bind(first, a))
                assertFalse(android.webkit.CookieManager.getInstance().acceptCookie())
                assertNull(android.webkit.CookieManager.getInstance().getCookie(address))
            } finally {
                first.destroy()
                second.destroy()
                ordinary.destroy()
                BrowserProfiles.release(first)
                BrowserProfiles.release(second)
                BrowserProfiles.release(ordinary)
                BrowserProfiles.retire(app, a)
                BrowserProfiles.retire(app, b)
            }
            val replacement = WebView(app)
            try { assertFalse(BrowserProfiles.bind(replacement, a)) }
            finally { replacement.destroy() }
        }.getOrThrow()
    }

    private fun <T> runCatchingOnMain(body: () -> T): Result<T> {
        var result: Result<T>? = null
        InstrumentationRegistry.getInstrumentation().runOnMainSync { result = runCatching(body) }
        return checkNotNull(result)
    }
}
