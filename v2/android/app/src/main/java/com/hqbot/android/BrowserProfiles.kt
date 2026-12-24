package com.hqbot.android

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/** Only non-default profiles created by HQ can be stored or retired. A failed profile
 * assignment must never load a signed-in page in the application's default profile. */
internal object BrowserProfiles {
    private val generated = Regex("hq-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
    fun freshName() = "hq-" + id()
    fun name(raw: String): String? = raw.takeIf(generated::matches)
    fun supported() = runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) }.getOrDefault(false)
    // Android's first-party cookie switch affects every WebView in this process, even when
    // their stores are isolated. Never enable it while any private view remains attached.
    private val modes = java.util.WeakHashMap<WebView, Boolean>()
    private val retiredHere = mutableSetOf<String>()
    fun release(view: WebView) {
        modes.remove(view)
        if (modes.values.none { it }) runCatching { CookieManager.getInstance().setAcceptCookie(false) }
    }

    private fun queue(context: Context) = context.getSharedPreferences("hq-web-retired", Context.MODE_PRIVATE)

    /** Call on main, before this view loads any page or accesses a profile. */
    fun bind(view: WebView, profile: String?): Boolean {
        val signedIn = profile != null
        if (view in modes || modes.values.any { it != signedIn }) return false
        return try {
            val cookies = if (profile == null) CookieManager.getInstance() else {
                if (name(profile) == null || profile in retiredHere || queue(view.context).contains(profile) ||
                    !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return false
                WebViewCompat.setProfile(view, profile)
                val bound = WebViewCompat.getProfile(view)
                if (bound.name != profile) return false
                bound.cookieManager
            }
            cookies.setAcceptThirdPartyCookies(view, false)
            cookies.setAcceptCookie(signedIn)
            if (cookies.acceptCookie() != signedIn || cookies.acceptThirdPartyCookies(view)) return false
            modes[view] = signedIn
            true
        } catch (_: Exception) { release(view); false }
    }

    fun retire(context: Context, raw: String) {
        val name = name(raw) ?: return
        retiredHere += name
        queue(context).edit().putBoolean(name, true).apply()
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return
        val store = ProfileStore.getInstance()
        try {
            store.deleteProfile(name)
            queue(context).edit().remove(name).apply()
        } catch (_: IllegalStateException) {
            // WebKit refuses to delete a profile already loaded in this process.
            // Immediately clear its site state, retire its ID and retry on next cold start.
            runCatching {
                val existing = store.getProfile(name) ?: return
                existing.cookieManager.removeAllCookies(null)
                existing.webStorage.deleteAllData()
                existing.geolocationPermissions.clearAll()
            }
        }
    }

    fun cleanup(context: Context) {
        val retired = queue(context)
        val names = retired.all.keys.mapNotNull(::name)
        if (names.isEmpty() || !supported()) return
        for (name in names) runCatching { retire(context, name) }
    }
}
