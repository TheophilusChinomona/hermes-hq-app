package com.hqbot.android.library

import java.security.SecureRandom
import java.util.Base64
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun escapeHtml(value: String) = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    .replace("\"", "&quot;").replace("'", "&#39;")

/** Offline report format shared with native/DashboardEngine.swift and src/components/reportDocument.ts. */
internal object LibraryReport {
    private const val ITERATIONS = 600_000

    private fun plot(card: TileCard): String {
        if (card.points.size < 2) return ""
        val values = card.points
        val bars = card.style == "bar"
        val low = if (bars) minOf(values.min(), 0.0) else values.min()
        val high = if (bars) maxOf(values.max(), 0.0) else values.max()
        fun y(value: Double) = if (high == low) 60.0 else 112.0 - 104.0 * (value - low) / (high - low)
        fun n(value: Double) = "%.2f".format(Locale.ROOT, value)
        return buildString {
            append("""<svg viewBox="0 0 560 120" aria-hidden="true">""")
            if (bars) {
                val step = 560.0 / values.size
                values.forEachIndexed { i, value ->
                    val baseline = y(0.0)
                    val top = y(value)
                    append("""<rect x="${n((i + 0.12) * step)}" y="${n(minOf(top, baseline))}" width="${n(step * 0.76)}" height="${n(maxOf(0.6, abs(top - baseline)))}" rx="2"/>""")
                }
            } else {
                val line = values.mapIndexed { i, value -> n(560.0 * i / values.lastIndex) + "," + n(y(value)) }.joinToString(" ")
                append("""<polyline points="$line" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="3"/>""")
            }
            append("</svg><details><summary>Chart values</summary><dl>")
            values.forEachIndexed { i, value ->
                append("<dt>").append(escapeHtml(card.labels.getOrNull(i) ?: (i + 1).toString())).append("</dt>")
                append("<dd>").append(decimal(value)).append("</dd>")
            }
            append("</dl></details>")
        }
    }

    fun html(data: TileDocument): String = buildString {
        append("""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
<title>Dashboard report</title>
<style>
:root{color-scheme:light dark;font:1rem/1.5 system-ui,sans-serif}body{max-width:840px;margin:auto;padding:1rem;overflow-wrap:anywhere}
section{border:1px solid #8886;border-radius:16px;margin-bottom:1rem;padding:1.25rem}
h2{font-size:1.1rem;margin:0 0 .65rem}strong{font-size:1.8rem;font-variant-numeric:tabular-nums}p{white-space:pre-wrap}
dl{display:grid;grid-template-columns:1fr 1fr;gap:.5rem}dd{text-align:right;font-weight:600}dt,dd{margin:0}
small{display:block;opacity:.8;margin-top:.5rem}progress,svg{display:block;width:100%;margin:.6rem auto}
svg{color:#287de0;fill:currentColor;max-height:15rem}progress{height:1rem;accent-color:#287de0}summary{cursor:pointer}
.good{color:#157046}.bad{color:#b52838}@media(prefers-color-scheme:dark){.good{color:#62d99b}.bad{color:#ff94a0}}
</style><main>""")
        fun tone(value: String) = when (value) { "good", "bad" -> value; else -> "neutral" }
        for (card in data.cards) {
            append("<section><h2>").append(escapeHtml(card.title)).append("</h2>")
            when (card.kind) {
                "text" -> append("<p>").append(escapeHtml(card.text)).append("</p>")
                "chart" -> append(plot(card))
                "metric", "trend" -> {
                    append("<strong>").append(escapeHtml(card.value)).append("</strong> ")
                    append("<b class=\"").append(tone(card.tone)).append("\">").append(escapeHtml(card.change)).append("</b>")
                    append(plot(card))
                }
                "progress" -> {
                    append("<strong>").append((card.progress * 100).roundToInt()).append("%</strong>")
                    append("<progress max=\"1\" value=\"").append(card.progress).append("\"></progress>")
                    append(escapeHtml(card.summary))
                }
                else -> {
                    append("<dl>")
                    card.items.forEach { item ->
                        append("<dt>").append(escapeHtml(item.label)).append("</dt><dd class=\"")
                        append(tone(item.tone)).append("\">").append(escapeHtml(item.value)).append("</dd>")
                    }
                    append("</dl>")
                }
            }
            if (card.caption.isNotEmpty()) append("<small>").append(escapeHtml(card.caption)).append("</small>")
            append("</section>")
        }
        if (data.source.isNotEmpty()) append("<small>").append(escapeHtml(data.source)).append("</small>")
        if (data.asOf.isNotEmpty()) append("<small>As of ").append(escapeHtml(data.asOf)).append("</small>")
        append("</main>")
    }

    /** The only script is HQ's fixed unlock form. No untrusted text enters the envelope or its script. */
    fun seal(data: TileDocument, password: CharArray): ByteArray {
        require(password.size >= 10) { "Use at least 10 characters." }
        val random = SecureRandom()
        val salt = ByteArray(16).also(random::nextBytes)
        val nonce = ByteArray(18).also(random::nextBytes)
        val iv = ByteArray(12).also(random::nextBytes)
        val pass = PBEKeySpec(password, salt, ITERATIONS, 256)
        val key = try { SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(pass).encoded }
            finally { pass.clearPassword() }
        val bytes = html(data).toByteArray()
        val encrypted = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            cipher.doFinal(bytes)
        } finally {
            key.fill(0)
            bytes.fill(0)
        }
        fun base64(value: ByteArray): String = Base64.getEncoder().encodeToString(value)
        val scriptId = base64(nonce)
        return """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-$scriptId'; style-src 'unsafe-inline'; frame-src 'self' about:; form-action 'none'; base-uri 'none'">
<title>Protected report</title>
<style>body{margin:0;display:grid;place-items:center;height:100vh;font:1rem system-ui;color-scheme:light dark}iframe{width:100%;height:100%;border:0}form{padding:1rem}input,button{padding:.65em;font:inherit;max-width:100%;box-sizing:border-box}</style>
<body data-iv="${base64(iv)}" data-salt="${base64(salt)}" data-report="${base64(encrypted)}">
<form><h1>Protected report</h1><label>Password <input type="password" required autocomplete="off"></label>
<button>Open report</button><p role="alert"></p></form><script nonce="$scriptId">
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  const password = document.querySelector('input')
  const bytes = name => Uint8Array.from(atob(document.body.dataset[name]), c => c.charCodeAt(0))
  try {
    const material = await crypto.subtle.importKey('raw',new TextEncoder().encode(password.value),'PBKDF2',false,['deriveKey'])
    const key = await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes('salt'),hash:'SHA-256',iterations:$ITERATIONS},material,{name:'AES-GCM',length:256},false,['decrypt'])
    const contents = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes('iv')},key,bytes('report'))
    const frame = document.createElement('iframe')
    frame.title = 'Dashboard report'
    frame.setAttribute('sandbox','')
    frame.srcdoc = new TextDecoder().decode(contents)
    document.body.replaceChildren(frame)
  } catch {
    document.querySelector('[role=alert]').textContent = 'Check your password and the report file.'
    password.focus()
  }
})
</script>""".toByteArray()
    }
}
