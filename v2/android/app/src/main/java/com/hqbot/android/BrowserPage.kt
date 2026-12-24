package com.hqbot.android

import android.graphics.Bitmap
import androidx.compose.foundation.horizontalScroll
import androidx.compose.ui.platform.testTag
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal fun webLocation(input: String): String? {
    val clean = input.trim()
    if (clean.isEmpty() || clean.length > 8192 || clean.any { it.isWhitespace() || it.isISOControl() || it == '\\' }) return null
    val target = if ("://" in clean) clean else "https://$clean"
    val url = target.toHttpUrlOrNull() ?: return null
    if (!url.isHttps || url.username.isNotEmpty() || url.password.isNotEmpty() ||
        '@' in target.substringAfter("://").substringBefore('/')) return null
    return url.toString()
}

internal fun draftLink(url: String) = webLocation(url)?.toHttpUrlOrNull()?.newBuilder()?.query(null)?.fragment(null)?.build()?.toString()

@Composable internal fun BrowserPage(m: HqModel) {
    val account = m.account?.key ?: return
    val owner = m.selected?.key ?: "workspace"
    val group = m.webTabs(owner)
    val active = group.active
    val demo = m.engine == Engine.DEMO
    val profile = if (demo) null else BrowserProfiles.name(m.prefs.text("webProfile"))
    var list by remember(account, owner) { mutableStateOf(false) }
    var preview by remember(account, owner) { mutableStateOf<BrowserTab?>(null) }
    val focus = LocalFocusManager.current
    val source = m.api
    val tunnel = m.previewSession()
    var developing by remember(account, owner, source, tunnel, active.id) { mutableStateOf(false) }
    if (developing) {
        DevelopmentDialog(m, account, owner, source, tunnel, demo) { developing = false }
    }
    key(account, owner, active.id, active.resume, profile) {
        var input by remember { mutableStateOf(active.address) }
        var url by remember { mutableStateOf(if (active.resume) "" else active.address) }
        var error by remember { mutableStateOf("") }
        var browser by remember { mutableStateOf<AccountWebView?>(null) }
        var pending by remember { mutableStateOf(!demo && url.isNotEmpty()) }
        var committed by remember { mutableStateOf("") }
        var previous by remember { mutableStateOf(false) }
        var next by remember { mutableStateOf(false) }
        var document by remember { mutableStateOf(id()) }
        var highlight by remember { mutableStateOf("") }
        var isolated by remember { mutableStateOf(true) }
        val eligible = !developing && active.address.isNotEmpty() && !pending && isolated && error.isEmpty() &&
            active.address == url && input == url && (demo || committed == url)
        fun current() = m.account?.key == account && (m.selected?.key ?: "workspace") == owner &&
            m.browserTabs[owner]?.active?.id == active.id &&
            (demo || BrowserProfiles.name(m.prefs.text("webProfile")) == profile)
        fun visit(raw: String) {
            val target = webLocation(raw)
            if (!current()) return
            if (target == null) { error = "Enter an HTTPS address without sign-in details."; return }
            focus.clearFocus()
            if (!isolated) return
            error = ""
            input = target
            url = target
            // A link callback can outlive a bookmark or a change to Remember tabs.
            // Apply navigation to the current workspace, keeping both changes.
            val latest = m.browserTabs[owner] ?: return
            if (demo) {
                document = id()
                m.updateWebTabs(owner, latest.update(active.id, target, sampleSiteTitle(target)))
            } else if (active.resume) {
                m.updateWebTabs(owner, latest.update(active.id, target, active.title))
            } else {
                pending = true
                committed = ""
                browser?.loadUrl(target)
            }
        }
        BackHandler(previous && !list && preview == null) { browser?.goBack() }
        Column(Modifier.fillMaxSize()) {
            OutlinedTextField(input, { input = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag("browser.url"),
                singleLine = true, placeholder = { Text("Website address") }, keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go), keyboardActions = KeyboardActions(onGo = { visit(input) }),
                leadingIcon = if (profile != null) ({ Icon(Icons.Rounded.AccountCircle, "Website sign-ins enabled") }) else null,
                trailingIcon = { ActionIcon("Open website", Icons.AutoMirrored.Rounded.ArrowForward) { visit(input) } })
            if (pending) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (error.isNotEmpty()) Text(error, Modifier.padding(horizontal = 18.dp, vertical = 6.dp),
                color = MaterialTheme.colorScheme.error)
            Box(Modifier.weight(1f)) {
                when {
                    !isolated -> EmptyState("Sign-ins unavailable", "Close other HQ browser windows and try again. If this keeps happening, update Android System WebView or clear website data in Tabs.")
                    active.resume -> EmptyState(active.displayName, "Saved for this chat. Review the address above before reopening.", "Reopen page") {
                        visit(input)
                    }
                    demo -> SampleWebsite(url, ::visit, highlight)
                    url.isBlank() -> EmptyState(if (profile == null) "Browse privately" else "Browse with sign-ins",
                        if (profile == null) "Tabs belong to this chat. Cookies and scripts are off. Pin a page to keep it on this device."
                        else "This gateway uses its own website data on this device. Other gateways use separate profiles.")
                    else -> AndroidView(factory = { context ->
                        AccountWebView(context).apply web@{
                            if (!BrowserProfiles.bind(this, profile)) { pending = false; isolated = false; return@web }
                            browser = this
                            settings.apply {
                                javaScriptEnabled = profile != null
                                allowContentAccess = false
                                allowFileAccess = false
                                domStorageEnabled = profile != null
                                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                cacheMode = WebSettings.LOAD_NO_CACHE
                                safeBrowsingEnabled = true
                                builtInZoomControls = true
                                displayZoomControls = false
                                setSupportMultipleWindows(false)
                                setGeolocationEnabled(false)
                            }
                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                                    !current() || webLocation(request.url.toString()) == null || request.url.scheme != "https"

                                override fun onPageStarted(view: WebView, location: String, favicon: Bitmap?) {
                                    if (view !== browser || !current()) return
                                    browser?.stopFill()
                                    document = id()
                                    committed = ""
                                    pending = true
                                    error = ""
                                    input = location
                                }
                                override fun onPageFinished(view: WebView, location: String) {
                                    if (view !== browser || !current()) return
                                    val clean = webLocation(location)
                                    if (clean == null || clean != webLocation(view.url.orEmpty())) return
                                    pending = false
                                    previous = view.canGoBack()
                                    next = view.canGoForward()
                                    if (error.isNotEmpty()) return
                                    val currentTabs = m.browserTabs[owner] ?: return
                                    committed = clean
                                    url = clean
                                    input = clean
                                    m.updateWebTabs(owner, currentTabs.update(active.id, clean, view.title.orEmpty()))
                                }
                                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: android.webkit.WebResourceResponse) {
                                    if (view === browser && current() && request.isForMainFrame) {
                                        pending = false
                                        error = "The website returned an error (" + response.statusCode + ")."
                                    }
                                }
                                override fun onReceivedError(view: WebView, request: WebResourceRequest, failure: WebResourceError) {
                                    if (view === browser && current() && request.isForMainFrame) {
                                        pending = false
                                        error = "The page couldn’t load. Check the address and try again."
                                    }
                                }
                            }
                            loadUrl(url)
                        }
                    }, modifier = Modifier.fillMaxSize(), onRelease = { view ->
                        view.stopFill()
                        browser = null
                        view.stopLoading()
                        view.webViewClient = WebViewClient()
                        try { view.destroy() } finally { BrowserProfiles.release(view) }
                    })
                }
            }
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                IconButton({ browser?.goBack() }, enabled = previous) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Previous page") }
                IconButton({ browser?.goForward() }, enabled = next) { Icon(Icons.AutoMirrored.Rounded.ArrowForward, "Next page") }
                if (pending) ActionIcon("Stop loading", Icons.Rounded.Close) {
                    browser?.stopLoading()
                    pending = false
                    error = "Page load stopped."
                } else IconButton({ if (demo) visit(url) else browser?.reload() }, enabled = url.isNotEmpty()) {
                    Icon(Icons.Rounded.Refresh, "Reload")
                }
                IconButton(enabled = eligible, onClick = {
                    val latest = m.browserTabs[owner]
                    if (current() && latest != null && latest.active.address == url && latest.pinned == group.pinned) {
                        try { m.updateWebTabs(owner, latest.pin()) } catch (e: GatewayError) { m.warn(e) }
                    }
                }) {
                    Icon(if (group.pinned) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                        if (group.pinned) "Unpin page" else "Pin page")
                }
                TextButton({ list = true }, Modifier.testTag("browser.tabs")) { Text("Tabs (" + group.tabs.size + ")") }
                if ((tunnel != null || demo) && browser?.filling != true) {
                    ActionIcon("Developer preview", Icons.Rounded.Code) {
                        focus.clearFocus()
                        developing = true
                    }
                }
                AutofillAction(m, browser, profile?.let { FillPage(account, owner, active.id, document, it, url) },
                    eligible && !list && preview == null)
                if (m.selected != null && browser?.filling != true) {
                    val load = document
                    BrowserReading(m, active, load, browser, profile != null, eligible && !list && preview == null,
                        { current() && load == document && !pending && (demo || browser?.url == committed) },
                        highlight, { highlight = it })
                }
                TextButton({ preview = active.persisted()?.let(BrowserTab::restore)?.copy(id = active.id) },
                    Modifier.testTag("browser.ask"), enabled = eligible) { Text("Ask in chat") }
            }
        }
    }
    if (list) BrowserTabSheet(m, owner, group, profile, demo) { list = false }
    preview?.let { page ->
        Confirm("Add this page to your draft?", askPageTitle(page.title) + "\n\n" + page.address,
            "Add to draft", { preview = null }) {
            if (m.account?.key == account && owner == (m.selected?.key ?: "workspace") &&
                page.address.isNotEmpty() && m.webTabs(owner).active.let { it.id == page.id && it.safeAddress == page.address })
                m.askAboutPage(page.address, page.title)
        }
    }
}
