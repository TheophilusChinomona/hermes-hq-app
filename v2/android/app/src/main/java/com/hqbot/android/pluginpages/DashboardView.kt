package com.hqbot.android.pluginpages

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.hqbot.android.BrowserProfiles
import java.io.ByteArrayInputStream
import java.util.UUID
import org.json.JSONObject

internal class DashboardDocument(
    bundle: DashboardBundle, readOnly: Boolean, palette: String, asset: (String) -> ByteArray,
) {
    // No two dashboard openings share an origin, even after a close and reopen on the same Bot.
    val origin = "https://hq-${UUID.randomUUID()}.invalid"
    private val nonce = UUID.randomUUID().toString().replace("-", "")
    private val page = bundle.page
    private val profile = page.link.profile.takeUnless { it == "default" }.orEmpty()
    private val variables = JSONObject().put("name", page.link.plugin).put("label", page.link.title)
        .put("profile", profile).put("readOnly", readOnly).toString()

    // Serve the whole document from memory. Keep network loading off even for the first
    // script. Separate data URLs keep the bundle and the stylesheet out of the HTML parser.
    private fun data(mime: String, bytes: ByteArray) = "data:$mime;base64," +
        java.util.Base64.getEncoder().encodeToString(bytes)
    private fun script(bytes: ByteArray, plugin: Boolean = false): String {
        val source = data("application/javascript", bytes)
        val profileAttr = if (plugin) """ data-hermes-profile="$profile"""" else ""
        return """<script nonce="$nonce" src="$source"$profileAttr></script>"""
    }

    val html = buildString {
        append("""<!doctype html><html lang="en"><head><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-$nonce';
              style-src data: 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'none';
              base-uri 'none'; form-action 'none'; connect-src 'none'; worker-src 'none'; object-src 'none'">
            <meta name="referrer" content="no-referrer">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <style id="hq-vars">$palette</style>""")
        append(script("window.__HQ_PAGE__ = $variables;".toByteArray()))
        append(script(asset("android.js")))
        append(script(asset("tailwind.js")))
        append("""<style type="text/tailwindcss">""")
        append(asset("plugin-host.css").toString(Charsets.UTF_8))
        append("</style>")
        bundle.stylesheet?.let {
            append("""<link rel="stylesheet" href="${data("text/css", it)}">""")
        }
        append(script(asset("plugin-host.js")))
        append("""</head><body><div id="root"></div>""")
        append(script(bundle.code, plugin = true))
        append(script("window.__HQ_HOST__?.bundleRan();".toByteArray()))
        append("</body></html>")
    }
}

private const val BRIDGE = "hqDashboard"
internal fun dashboardAvailable(): Boolean =
    runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) }.getOrDefault(false)

/** A single document with no browser history, credentials or ordinary HTTP access. */
@SuppressLint("SetJavaScriptEnabled")
internal fun dashboardView(
    context: Context, document: DashboardDocument, active: () -> Boolean, failure: () -> Unit,
    message: (String, (String) -> Unit) -> Unit,
): WebView {
    val web = WebView(context)
    try {
        check(BrowserProfiles.bind(web, null) && dashboardAvailable())
        web.settings.apply {
            allowContentAccess = false
            allowFileAccess = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            blockNetworkLoads = true
            domStorageEnabled = false
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(true)
            javaScriptEnabled = true
        }
        web.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        web.isSaveEnabled = false
        web.setDownloadListener { _, _, _, _, _ -> }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                // WebView may ask its client for the in-memory data URL itself as
                // well as the nonce-authorized inline scripts and stylesheets.
                if (request.url.scheme == "data") return null
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden",
                    mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame && active()) failure()
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (active()) failure()
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage) = true
            override fun onPermissionRequest(request: PermissionRequest) = request.deny()
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
                callback.invoke(origin, false, false)
            override fun onJsAlert(view: WebView, url: String, message: String, result: android.webkit.JsResult): Boolean {
                result.cancel()
                return true
            }
            override fun onJsConfirm(view: WebView, url: String, message: String, result: android.webkit.JsResult): Boolean {
                result.cancel()
                return true
            }
            override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String?,
                                   result: android.webkit.JsPromptResult): Boolean {
                result.cancel()
                return true
            }
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
            error("This WebView cannot display interactive dashboards.")
        WebViewCompat.addWebMessageListener(web, BRIDGE, setOf(document.origin)) { source, value, origin, main, proxy ->
            if (source === web && main && origin.scheme == "https" && origin.host == Uri.parse(document.origin).host &&
                origin.port in setOf(-1, 443) && active() &&
                value.type == WebMessageCompat.TYPE_STRING) {
                val text = value.data
                if (text != null && text.length <= 65536) message(text) { answer ->
                    if (active() && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
                        runCatching { proxy.postMessage(answer) }
                }
            }
        }
        web.loadDataWithBaseURL(document.origin + "/", document.html, "text/html", "utf-8", null)
        return web
    } catch (error: Exception) {
        releaseDashboard(web)
        throw error
    }
}

internal fun releaseDashboard(web: WebView) {
    BrowserProfiles.release(web)
    runCatching {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.removeWebMessageListener(web, BRIDGE)
        }
        web.stopLoading()
        web.webChromeClient = null
        web.webViewClient = WebViewClient()
    }
    web.destroy()
}
