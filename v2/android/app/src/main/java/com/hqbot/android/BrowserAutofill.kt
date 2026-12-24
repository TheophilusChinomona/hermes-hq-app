package com.hqbot.android

import android.content.Context
import android.util.SparseArray
import android.view.View
import android.view.ViewStructure
import android.view.WindowManager
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.webkit.WebView
import androidx.activity.compose.LocalActivity
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.delay
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal data class FillPage(
    val account: String, val chat: String, val tab: String, val load: String, val profile: String, val address: String
) {
    val site get() = address.toHttpUrlOrNull()?.let { it.scheme + "://" + it.host + if (it.port == 443) "" else ":" + it.port }
    override fun toString() = "Sign-in page"
}

internal class DocumentFill {
    private var page: FillPage? = null
    private var until = 0L

    fun start(target: FillPage, current: FillPage?, now: Long): Boolean {
        stop()
        if (target != current || target.account.isBlank() || target.chat.isBlank() || target.tab.isBlank() ||
            target.profile.isBlank() || target.load.isBlank() || target.address != webLocation(target.address)) return false
        page = target
        until = now + 60_000
        return true
    }

    fun permits(current: FillPage?, location: String?, now: Long): Boolean {
        if (page != null && page == current && location == page?.address && now >= until - 60_000 && now < until)
            return true
        stop()
        return false
    }

    fun stop() { page = null; until = 0L }
}

/** Android's selected autofill service owns field selection and filling. Neither the app's Bot
 * connection nor page tools receive an autofill value. Only an explicitly enabled page participates. */
internal class AccountWebView(context: Context) : WebView(context) {
    private val rule = DocumentFill()
    private var authorization: (() -> FillPage?)? = null
    var filling by mutableStateOf(false)
        private set

    init {
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    }

    fun allowOnce(page: FillPage, current: () -> FillPage?): Boolean {
        val manager = context.getSystemService(AutofillManager::class.java) ?: return false
        if (!manager.isEnabled || !isAttachedToWindow || url != page.address) return false
        if (!rule.start(page, current(), android.os.SystemClock.elapsedRealtime())) return false
        authorization = current
        filling = true
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
        return try {
            requestFocus()
            manager.requestAutofill(this)
            true
        } catch (_: Exception) { stopFill(); false }
    }

    fun stopFill() {
        rule.stop()
        authorization = null
        if (!filling) return
        filling = false
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        runCatching { context.getSystemService(AutofillManager::class.java)?.cancel() }
    }

    private fun permitted() = filling && isAttachedToWindow &&
        rule.permits(authorization?.invoke(), url, android.os.SystemClock.elapsedRealtime())

    override fun onProvideAutofillVirtualStructure(structure: ViewStructure, flags: Int) {
        if (permitted()) super.onProvideAutofillVirtualStructure(structure, flags)
    }

    override fun autofill(values: SparseArray<AutofillValue>) {
        if (!permitted()) { stopFill(); return }
        try { super.autofill(values) } finally { post { stopFill() } }
    }
}

@Composable internal fun AutofillAction(model: HqModel, web: AccountWebView?, page: FillPage?, eligible: Boolean) {
    if (web == null || page == null) return
    val window = LocalActivity.current?.window
    var review by remember(page, eligible, model.inForeground) { mutableStateOf(false) }
    val current by rememberUpdatedState {
        page.takeIf {
            eligible && model.inForeground && !model.switching && model.account?.key == page.account &&
                model.nav.page == "browser" && (model.selected?.key ?: "workspace") == page.chat &&
                model.prefs.text("webProfile") == page.profile && model.webTabs(page.chat).active.id == page.tab
        }
    }
    DisposableEffect(page, web, model.inForeground, eligible) { onDispose { web.stopFill() } }
    if (web.filling) {
        DisposableEffect(window) {
            val secure = ((window?.attributes?.flags ?: 0) and WindowManager.LayoutParams.FLAG_SECURE) != 0
            window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            onDispose { if (!secure) window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
        }
        LaunchedEffect(page, web) { delay(60_000); web.stopFill() }
    }
    TextButton({ if (web.filling) web.stopFill() else review = true },
        enabled = eligible, modifier = Modifier.testTag("browser.autofill")) {
        Text(if (web.filling) "Stop autofill" else "Autofill")
    }
    if (review) Confirm("Use Android autofill?", "Check the site before choosing a login.\n\n" + page.site +
        "\n\nYour Android autofill provider can fill this page for one minute. Navigation cancels access. HQ won’t send field values to your Bot.",
        "Allow once", { review = false }) {
        if (!web.allowOnce(page) { current() }) model.notice = "Choose an autofill provider in Android settings and reopen this page."
    }
}
