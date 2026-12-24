package com.hqbot.android

import android.webkit.WebView
import com.hqbot.android.rich.RichDialog
import com.hqbot.android.rich.RichTopBar
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

// A fixed, local reader. Never evaluate a remote selector, supplied JavaScript or page-defined action.
// Restrict the snapshot to visible text and labels. Ignore embedded documents and editable controls.
private const val READ_VISIBLE_PAGE = """
(function () {
  if (!document.body || document.querySelector('input[type=password],input[autocomplete*=password],input[autocomplete=one-time-code]'))
      return null;
  const skip = 'form,input,textarea,select,option,script,style,template,iframe,object,embed,'+
               '[contenteditable],[hidden],[inert],[aria-hidden=true],[autocomplete],code,pre';
  function visible(el) {
    if (!el || el.closest(skip) || !el.getClientRects().length) return false;
    const style = getComputedStyle(el);
    return style.visibility === 'visible' && style.display !== 'none' && style.opacity !== '0';
  }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text = '', n = 0;
  while (walk.nextNode() && n++ < 5000 && text.length < 24000) {
    let node = walk.currentNode, el = node.parentElement;
    if (!visible(el)) continue;
    const word = node.nodeValue.slice(0,24000).trim();
    if (word) text += word + '\n';
  }
  const controls = [];
  const nodes = document.querySelectorAll('a[href],button,summary,[role=button],[role=link]');
  for (let i=0; i<Math.min(nodes.length,400) && controls.length<60; i++) {
    const el = nodes[i];
    if (!visible(el) || el.disabled || el.querySelector(skip)) continue;
    const label = (el.innerText || '').replace(/\s+/g,' ').trim();
    if (label && label.length<=96) controls.push({
      label:label, role:el.matches('a,[role=link]') ? 'link' : 'button'
    });
  }
  return {url:location.href, protected:false, text:text.slice(0,24000), controls:controls};
})()
"""

private fun sampleReading(tab: BrowserTab): PageReading? {
    val title = sampleSiteTitle(tab.address)
    val controls = listOf("gallery", "materials", "finishes")
        .map { sampleSiteTitle(STUDIO + it) }.filter { it != title }
        .map { obj("label" to it, "role" to "link") }
    return PageReading.read(tab, obj("url" to tab.address, "protected" to false,
        "text" to sampleSiteText(title), "controls" to JSONArray(controls)))
}

@Composable internal fun BrowserReading(
    model: HqModel, tab: BrowserTab, token: String, web: WebView?, signedIn: Boolean,
    eligible: Boolean, current: () -> Boolean, mark: String, highlight: (String) -> Unit
) {
    val demo = model.engine == Engine.DEMO
    val chat = model.chat
    val api = model.api
    val account = model.account?.key ?: return
    val owner = model.selected?.key ?: return
    val profile = model.selected?.profile ?: return
    val identity = PageBinding(account, profile, owner, chat?.runtime.orEmpty(), chat?.generation ?: -1L,
        tab.id, token, tab.address)
    val coordinator = model.pageTools
    val canRead = eligible && model.inForeground && current() && (demo || web != null)
    val fresh by rememberUpdatedState {
        canRead && model.inForeground && model.account?.key == account && model.selected?.key == owner &&
            model.api === api && model.chat?.runtime == chat?.runtime && model.chat?.generation == chat?.generation &&
            model.nav.page == "browser" && current() && model.browserTabs[owner]?.active?.address == tab.address &&
            (demo || web?.url == tab.address)
    }
    key(identity, api, canRead, web) {
        var active by remember { mutableStateOf(true) }
        var confirm by remember { mutableStateOf(false) }
        var reading by remember { mutableStateOf<PageReading?>(null) }
        var details by remember { mutableStateOf(false) }
        var waiting by remember { mutableStateOf(false) }
        var sharing by remember { mutableStateOf(false) }
        var changedScripts by remember { mutableStateOf(false) }
        var reviewText by remember { mutableStateOf(false) }
        fun clear() {
            coordinator.stop(identity)
            reading = null
            details = false
            sharing = false
            reviewText = false
            if (changedScripts && web != null) runCatching { web.settings.javaScriptEnabled = false }
            changedScripts = false
            if (mark.isNotBlank()) runCatching { web?.clearMatches() }
            highlight("")
        }
        DisposableEffect(Unit) { onDispose { active = false; clear() } }
        @android.annotation.SuppressLint("SetJavaScriptEnabled")
        fun scan(complete: (PageReading?) -> Unit) {
            if (!active || !fresh() || waiting) return
            if (demo) { complete(sampleReading(tab)); return }
            if (web == null) return
            waiting = true
            try {
                if (!signedIn && !web.settings.javaScriptEnabled) {
                    changedScripts = true
                    web.settings.javaScriptEnabled = true
                }
                web.evaluateJavascript(READ_VISIBLE_PAGE) { value ->
                    if (active) {
                        waiting = false
                        complete(if (fresh() && value != null && value.length < 160_000)
                            runCatching { PageReading.read(tab, JSONObject(value)) }.getOrNull() else null)
                    }
                }
            } catch (_: Exception) {
                waiting = false
                complete(null)
            }
        }
        fun expired() {
            clear()
            model.notice = "The page changed or contains protected fields. Open page tools again on a readable page."
        }
        fun markControl(label: String) {
            if (!fresh()) return
            web?.clearMatches()
            if (label.isNotBlank()) web?.findAllAsync(label)
            highlight(label)
        }
        TextButton({
            if (reading == null) confirm = true else details = true
        }, Modifier.testTag("browser.tools"), enabled = canRead && !waiting) {
            Text(when {
                waiting -> "Reading…"
                sharing -> "Sharing controls"
                mark.isNotBlank() -> "Highlight"
                else -> "Page tools"
            })
        }
        if (confirm) Confirm("Read this page?",
            if (demo) "Review a fictional page, highlight a link or add an excerpt to your draft."
            else "HQ will collect visible text and link labels on this page. This allows scripts in this tab while page tools are active. Form fields are excluded. Review anything private before sharing.",
            "Review page", { confirm = false }) {
            scan { result ->
                if (result == null) expired() else { reading = result; details = true }
            }
        }
        val request = coordinator.pending?.takeIf { it.owner == identity && sharing }
        val snapshot = reading
        if (snapshot != null && details && request == null) {
            RichDialog("Page tools", { details = false }, 680.dp) {
                RichTopBar("Page tools", { details = false }, snapshot.title) {}
                Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
                    Text(snapshot.url, style = MaterialTheme.typography.bodySmall, color = muted)
                    if (!demo && api is HermesGateway && chat != null && chat.runtime.isNotBlank() &&
                        model.currentGateway(api) && !model.readOnly) {
                        Toggle("Let this Bot ask about the page", sharing,
                            "Each read or highlight needs review. Leaving this tab stops requests.") {
                            if (it && fresh()) { coordinator.share(identity, snapshot); sharing = true }
                            else { coordinator.stop(identity); sharing = false }
                        }
                    }
                    if (mark.isNotBlank()) TextButton({ markControl("") }) { Text("Clear highlight") }
                    if (snapshot.controls.isNotEmpty()) {
                        Section("Highlight on page")
                        snapshot.controls.forEachIndexed { i, item ->
                            TextButton({
                                scan { next ->
                                    if (next != snapshot) expired()
                                    else { markControl(item.label); details = false }
                                }
                            }, Modifier.testTag("browser.mark.$i"), enabled = !waiting) { Text(item.label) }
                        }
                    }
                    if (snapshot.text.isNotBlank()) {
                        Section("Page text")
                        SelectionContainer { Text(snapshot.text, Modifier.testTag("browser.excerpt")) }
                        TextButton({ reviewText = true }, Modifier.testTag("browser.excerpt.review")) { Text("Review in chat") }
                    }
                    OutlinedButton({ clear() }, Modifier.padding(vertical = 12.dp)) { Text("Close page tools") }
                }
            }
            if (reviewText) Confirm("Add this excerpt to your draft?",
                snapshot.url + "\n\n" + snapshot.text.take(2000), "Add to draft", { reviewText = false }) {
                scan { next ->
                    if (next != snapshot || !fresh()) expired()
                    else { clear(); model.append(snapshot.url + "\n\n" + snapshot.text.take(2000)) }
                }
            }
        }
        if (request != null) {
            LaunchedEffect(request) {
                delay((request.expires - timeNow()).coerceAtLeast(0))
                coordinator.finish(request, null, null, false)
            }
            fun decline() { coordinator.finish(request, null, null, false) }
            val title = when (request.action) {
                "pin" -> "Highlight this control?"
                "unpin" -> "Clear highlights?"
                "elements" -> "Share control labels?"
                else -> "Share this text?"
            }
            AlertDialog(onDismissRequest = ::decline, title = { Text(title) }, text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text(request.page.title, style = MaterialTheme.typography.titleSmall)
                    Text(request.page.url, color = muted, style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(12.dp))
                    SelectionContainer {
                        Text(when (request.action) {
                            "pin" -> request.control?.label.orEmpty()
                            "unpin" -> "The Bot will be told that the highlights were cleared."
                            "elements" -> request.value.rows("elements").joinToString("\n") { it.text("label") + " · " + it.text("role") }
                            else -> request.value.text("text")
                        })
                    }
                }
            }, confirmButton = {
                TextButton({
                    scan { next ->
                        val ok = coordinator.finish(request, identity.takeIf { fresh() }, next, true)
                        if (ok && request.action in listOf("pin", "unpin")) markControl(request.control?.label.orEmpty())
                        if (!ok && next != snapshot) expired()
                    }
                }, enabled = !waiting) { Text(if (request.action in setOf("pin", "unpin")) "Allow once" else "Share once") }
            }, dismissButton = { TextButton(::decline) { Text("Decline") } })
        }
    }
}
