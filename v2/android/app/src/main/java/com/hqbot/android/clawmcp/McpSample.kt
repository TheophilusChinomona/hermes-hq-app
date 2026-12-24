package com.hqbot.android.clawmcp

import org.json.JSONArray
import org.json.JSONObject

/** Per-page fictional data. No host read, handoff or persistent storage is used in demo mode. */
internal class McpSample(private val owner: McpOwner) {
    init { require(owner.demo) }

    private var revision = 1
    private val mcp = JSONObject(
        """
        {
          "apps":{"enabled":true},
          "servers":{
            "calendar":{"url":"https://calendar.example.com/mcp","transport":"streamable-http",
              "supportsParallelToolCalls":true,"sslVerify":true},
            "field-notes":{"url":"https://notes.example.com/mcp","transport":"sse",
              "toolFilter":["browse"],"enabled":false},
            "workshop":{"url":"https://studio.example.com/mcp","transport":"sse","toolFilter":["palette"]}
          }
        }
        """.trimIndent(),
    )
    private val hash get() = "sample-$revision"

    fun apply(change: McpChange): JSONObject {
        check(change.before.hash == hash)
        val patch = change.patch().getJSONObject("mcp")
        val server = change.server
        if (server == null) {
            mcp.getJSONObject("apps").put("enabled", patch.getJSONObject("apps").getBoolean("enabled"))
        } else {
            val fields = patch.getJSONObject("servers").getJSONObject(server.name)
            val target = mcp.getJSONObject("servers").getJSONObject(server.name)
            for (key in fields.keys()) {
                if (fields.isNull(key)) target.remove(key) else target.put(key, fields.get(key))
            }
        }
        revision++
        return JSONObject().put("ok", true).put("hash", hash)
    }

    fun read(method: McpRead, params: JSONObject): JSONObject {
        val main = "agent:${owner.profile}:main"
        val second = "agent:${owner.profile}:studio"
        val conversation = params.opt("sessionKey")
        val server = params.opt("serverName")
        return when (method) {
            McpRead.Config -> JSONObject().put("hash", hash).put("sourceConfig", JSONObject().put("mcp", mcp))
            McpRead.Agents -> JSONObject().put("mainKey", "main")
            McpRead.Sessions -> JSONObject().put("sessions", JSONArray()
                .put(JSONObject().put("key", main))
                .put(JSONObject().put("key", second).put("label", "Studio plans")))
            McpRead.Discover -> {
                val servers = JSONArray()
                fun group(name: String, entries: String) {
                    if (mcp.getJSONObject("servers").getJSONObject(name).opt("enabled") == false) return
                    servers.put(JSONObject().put("serverName", name).put("settings", JSONObject())
                        .put("entrypoints", JSONArray(entries)))
                }
                if (conversation == main) {
                    group("calendar", """[{"title":"Week view","toolName":"week","entrypoint":{"type":"global",
                        "quickAction":{}}},{"title":"Agenda","toolName":"week","entrypoint":{"type":"thread"}}]""")
                    group("field-notes", """[{"title":"Notebook","toolName":"browse"}]""")
                }
                group("workshop", """[{"title":"Palette","toolName":"palette","entrypoint":{"type":"file"}}]""")
                JSONObject().put("sessionKey", conversation).put("servers", servers).put("onboarding",
                    JSONArray("""[{"pluginId":"library","title":"Reading list"}]"""))
            }
            McpRead.Settings -> JSONObject().put("sessionKey", conversation).put("serverName", server)
                .put("enabled", true).put("apps", JSONObject().put("sample", JSONObject()))
            McpRead.Mentions -> {
                val examples = when (server) {
                    "calendar" -> listOf("Studio planning", "Weekly review")
                    "workshop" -> listOf("Studio swatches", "Autumn palette")
                    else -> listOf("Studio notes", "Sketches")
                }
                val resources = JSONArray()
                for (name in examples.filter { it.contains(params.getString("query"), ignoreCase = true) }) {
                    resources.put(JSONObject().put("name", name))
                }
                JSONObject().put("sessionKey", conversation).put("serverName", server).put("resources", resources)
            }
        }
    }
}
