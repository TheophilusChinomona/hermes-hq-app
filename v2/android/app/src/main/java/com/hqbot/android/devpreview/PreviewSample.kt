package com.hqbot.android.devpreview

// Entirely fictional and local. Links, filters, relative assets and history
// exercise the same restricted reader as a user-opened page.
internal class SamplePreviewSource : PreviewSource {
    @Volatile private var closed = false

    override fun get(pathAndQuery: String): PreviewFile? {
        if (closed) return null
        if (pathAndQuery == "/walks.css") return PreviewFile("text/css", styles.toByteArray())
        val content = when (pathAndQuery) {
            "/" -> list("All")
            "/?view=woods" -> list("Woods")
            "/?view=coast" -> list("Coast")
            else -> {
                val walk = walks.firstOrNull { pathAndQuery == "/walks/" + it.slug } ?: return null
                """<a class="return" href="/">All walks</a>
                <div class="scene ${walk.slug}"></div>
                <p class="meta">${walk.kind} · ${walk.duration}</p>
                <h1>${walk.title}</h1><p>${walk.note}</p>
                <details><summary>What to bring</summary><p>${walk.pack}</p></details>"""
            }
        }
        val html = """<!doctype html><html><head><link rel="stylesheet" href="/walks.css"></head>
            <body><main><header><b>Fieldbook</b><small>Weekend edition</small></header>
            $content</main></body></html>"""
        return PreviewFile("text/html; charset=utf-8", html.toByteArray())
    }

    override fun close() {
        closed = true
    }

    private fun list(selection: String): String {
        val filters = listOf("All", "Woods", "Coast").joinToString("") { name ->
            val url = if (name == "All") "/" else "?view=" + name.lowercase()
            val selected = if (selection == name) " aria-current=\"page\"" else ""
            """<a href="$url"$selected>$name</a>"""
        }
        val cards = walks.filter { selection == "All" || it.kind == selection }.joinToString("") { walk ->
            """<a class="card" href="walks/${walk.slug}"><div class="scene ${walk.slug}"></div>
                <div class="copy"><small>${walk.kind} · ${walk.duration}</small>
                <h2>${walk.title}</h2></div></a>"""
        }
        return """<h1>Short walks</h1><nav aria-label="Filter walks">$filters</nav>
            <section>$cards</section>"""
    }
}

private data class Walk(
    val slug: String,
    val kind: String,
    val duration: String,
    val title: String,
    val note: String,
    val pack: String,
)

private val walks = listOf(
    Walk(
        "cove", "Coast", "35 min", "Pebbleglass Cove",
        "A path through the dunes opens onto a beach of smooth grey stones. Listen for the first wave rolling back.",
        "A windbreaker and a small sketchbook.",
    ),
    Walk(
        "grove", "Woods", "50 min", "Fernbell Grove",
        "Follow the soft green trail past the fallen cedar. The last bend frames a clearing full of tiny ferns.",
        "A hand lens and a pencil for leaf rubbings.",
    ),
    Walk(
        "point", "Coast", "20 min", "Apricot Point",
        "Watch the light move across the headland from the old lookout bench. The cliffs turn amber before sunset.",
        "A warm layer and a flask of tea.",
    ),
)

private const val styles = """
:root{color-scheme:light dark;--paper:#faf9f3;--ink:#1b342c;--line:#ced6c9;--soft:#446155;--card:#fff}
@media(prefers-color-scheme:dark){
:root{--paper:#101b19;--ink:#f3f5eb;--line:#41534e;--soft:#b4ccc1;--card:#1f302c}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.55 system-ui,sans-serif}
main{max-width:980px;margin:auto;padding:16px 5% 32px}
header,nav{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
header{justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:12px}
header b{letter-spacing:.04em;font-size:1.1rem}
small,.meta{color:var(--soft);font-size:.875rem}
h1,h2{font-family:Georgia,serif;font-weight:500;line-height:1.1;margin:8px 0;overflow-wrap:anywhere}
h1{font-size:2.25rem;margin:20px 0 16px;letter-spacing:-.03em}
h2{font-size:1.55rem;margin:4px 0}
a,summary{display:inline-block;min-height:48px;color:inherit;padding:11px 0;cursor:pointer}
nav a{padding:10px 16px;border:1px solid var(--line);border-radius:28px;text-decoration:none}
a[aria-current]{background:var(--ink);color:var(--paper);border-color:var(--ink)}
section{margin-top:18px;display:grid;gap:16px;grid-template-columns:1fr}
@media(min-width:520px){section{grid-template-columns:repeat(2,1fr)}}
@media(min-width:780px){section{grid-template-columns:repeat(3,1fr)}}
.card{display:block;padding:0;border-radius:16px;overflow:hidden;text-decoration:none;
border:1px solid var(--line);background:var(--card)}
.copy{padding:12px 16px 16px}
.scene{height:152px;background:
radial-gradient(ellipse 85% 64% at 15% 117%,var(--front) 99%,transparent 100%),
radial-gradient(ellipse 73% 65% at 95% 98%,var(--back) 99%,transparent 100%),
radial-gradient(circle at 38% 35%,#fff2bb 0 19px,transparent 20px),
linear-gradient(var(--sky),#ffe9c8)}
.cove{--front:#21586b;--back:#569b9c;--sky:#95cdd9}
.grove{--front:#244f41;--back:#789865;--sky:#c3dcc4}
.point{--front:#824739;--back:#dd8957;--sky:#efa884}
main>.scene{border-radius:16px;height:32vh;min-height:128px;max-height:320px}
details{border-top:1px solid var(--line)}
summary{display:list-item;min-height:48px;font-weight:600}
p{max-width:60ch;margin:14px 0}
"""
