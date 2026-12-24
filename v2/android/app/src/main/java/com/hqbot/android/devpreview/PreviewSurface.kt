package com.hqbot.android.devpreview

import android.os.Build
import android.view.View
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import java.io.ByteArrayInputStream

/** No source, original URL or account data is given to the Android renderer. */
@Composable
internal fun PreviewSurface(
    document: PreviewDocument,
    onVisit: (PreviewAddress) -> Unit,
    onUnavailable: () -> Unit,
) {
    // A new opaque data: origin and a separate view for every navigation.
    key(document) {
        AndroidView<View>(
            modifier = Modifier.fillMaxSize(),
            factory = { context ->
                var created: WebView? = null
                try {
                    WebView(context).apply {
                        created = this
                        restrictPreview()
                        webViewClient = OfflineClient(document, onVisit, onUnavailable)
                        loadData(document.base64, "text/html", "base64")
                    }
                } catch (_: Exception) {
                    created?.destroy()
                    // Some devices have no enabled WebView provider.
                    View(context).apply { post { onUnavailable() } }
                }
            },
            onReset = null,
            onRelease = { view ->
                if (view is WebView) view.destroy()
            },
        )
    }
}

@Suppress("DEPRECATION")
private fun WebView.restrictPreview() {
    isSaveEnabled = false
    isSaveFromParentEnabled = false
    importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    if (Build.VERSION.SDK_INT >= 30) {
        importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
    }
    isLongClickable = false
    settings.apply {
        blockNetworkLoads = true
        blockNetworkImage = true
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        cacheMode = WebSettings.LOAD_NO_CACHE
        allowFileAccess = false
        allowContentAccess = false
        allowFileAccessFromFileURLs = false
        allowUniversalAccessFromFileURLs = false
        javaScriptEnabled = false
        javaScriptCanOpenWindowsAutomatically = false
        domStorageEnabled = false
        databaseEnabled = false
        saveFormData = false
        setGeolocationEnabled(false)
        setSupportMultipleWindows(false)
        setSupportZoom(true)
        builtInZoomControls = true
        displayZoomControls = false
        useWideViewPort = true
    }
}

private class OfflineClient(
    private val page: PreviewDocument,
    private val visit: (PreviewAddress) -> Unit,
    private val unavailable: () -> Unit,
) : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        page.destination(
            action = request.url.toString(),
            mainFrame = request.isForMainFrame,
            gesture = request.hasGesture(),
            redirect = request.isRedirect,
            method = request.method,
        )?.let(visit)
        return true
    }

    @Deprecated("Requests without gesture information are always blocked")
    override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean = true

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        // Only the inline document and its embedded images can reach the renderer.
        if (request.url.scheme == "data") return null
        return WebResourceResponse(
            "text/plain", "UTF-8", 403, "Blocked",
            mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)),
        )
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame) unavailable()
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        unavailable()
        return true
    }
}
