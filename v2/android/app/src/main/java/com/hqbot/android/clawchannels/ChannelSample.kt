package com.hqbot.android.clawchannels

import org.json.JSONArray
import org.json.JSONObject

/** Fictional, in-memory data for the demo and offline fixtures. No host callbacks or transport. */
internal class ChannelSample(
    private val now: Long = System.currentTimeMillis(),
    readOnly: Boolean = false,
) {
    val owner = ChannelOwner(
        "sample", "Otto", listOf("Otto"), readOnly, ChannelRead.entries.toSet(), checkGranted = true, sample = true,
    )
    val link = ChannelLink(owner, { true }, { op, params -> read(op, params) }, { submit(it) })
    private val checked = mutableSetOf<String>()

    fun read(operation: ChannelRead, params: JSONObject): JSONObject = when (operation) {
        ChannelRead.Status -> {
            check(params.length() == 1 && params.opt("probe") == false)
            status()
        }
        ChannelRead.Schema -> {
            check(params.length() == 1)
            val path = params.getString("path")
            check(path in listOf("channels.telegram", "channels.slack", "channels.signal", "channels.discord"))
            val properties = JSONObject().put("enabled", JSONObject()).put("groupPolicy", JSONObject())
                .put("dmPolicy", JSONObject()).put("streaming", JSONObject())
            JSONObject().put("path", path).put("schema", JSONObject().put("properties", properties))
        }
        ChannelRead.Config -> {
            check(params.length() == 0)
            val telegram = JSONObject().put("enabled", true).put("dmPolicy", "pairing")
                .put("groupPolicy", "allowlist").put("historyLimit", 30)
                .put("accounts", JSONObject().put("desk", JSONObject().put("linkPreview", false)))
            val channels = JSONObject().put("telegram", telegram)
                .put("slack", JSONObject().put("enabled", true).put("mode", "socket"))
                .put("signal", JSONObject().put("enabled", false))
            JSONObject().put("valid", true).put("sourceConfig", JSONObject().put("channels", channels))
        }
    }

    private fun submit(request: ReviewedChannelCheck): JSONObject {
        check(request.method == CHANNEL_STATUS && !owner.readOnly)
        val params = request.consume()
        check(params.opt("probe") == true && params.opt("timeoutMs") == 30_000)
        val channel = params.opt("channel") as? String
        check(params.length() == if (channel == null) 2 else 3)
        if (channel == null) checked.addAll(listOf("telegram", "slack", "signal")) else checked.add(channel)
        return status()
    }

    fun status(): JSONObject {
        fun account(id: String, name: String, online: Boolean, mode: String, age: Long) =
            JSONObject().put("accountId", id).put("name", name).put("configured", true)
                .put("enabled", true).put("connected", online).put("running", online)
                .put("healthState", if (online) "healthy" else "disconnected")
                .put("mode", mode).put("dmPolicy", "pairing").put("lastInboundAt", now - age)
                .put("lastConnectedAt", now - age * 3).put("lastOutboundAt", now - age * 2)
                .put("lastProbeAt", now - age / 2).put("probe", JSONObject().put("ok", online))
        val online = "slack" in checked
        val services = JSONObject()
            .put("telegram", JSONObject().put("configured", true).put("running", true).put("connected", true))
            .put("slack", JSONObject().put("configured", true).put("running", online).put("connected", online))
            .put("signal", JSONObject().put("configured", true).put("enabled", false).put("running", false))
            .put("discord", JSONObject().put("configured", false))
        for (id in checked) services.getJSONObject(id).put("probe", JSONObject().put("ok", true)).put("lastProbeAt", now)
        val accounts = JSONObject()
            .put("telegram", JSONArray().put(account("desk", "Desk", true, "polling", 120_000L))
                .put(account("alerts", "Updates", true, "webhook", 1_800_000L)))
            .put("slack", JSONArray().put(account("desk", "Studio", online, "socket", 3_600_000L)))
        val issues = JSONArray()
        if (!online) issues.put(JSONObject().put("channel", "slack").put("accountId", "desk").put("kind", "connection"))
        return JSONObject().put("channels", services).put("channelAccounts", accounts)
            .put("channelOrder", JSONArray().put("telegram").put("slack").put("signal").put("discord"))
            .put("channelDefaultAccountId", JSONObject().put("telegram", "desk")).put("statusIssues", issues)
    }
}
