package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** A separate wire fixture for the Juniper scheduler. Never runs a job. */
internal class LoopbackJobs {
    val methods = listOf("cron.list", "cron.get", "cron.status", "cron.runs", "cron.history",
        "cron.add", "cron.update", "cron.run", "cron.remove")
    private val jobs = linkedMapOf("linen" to JSONObject("""{
        "id":"linen","agentId":"juniper","name":"Linen samples","enabled":true,"configRevision":"1",
        "sessionTarget":"isolated","wakeMode":"now",
        "schedule":{"kind":"cron","expr":"0 9 * * 1-5","tz":"UTC","staggerMs":0},
        "payload":{"kind":"agentTurn","message":"List the sample colors in stock."},
        "delivery":{"mode":"none"},"state":{"lastRunAtMs":1800000000000}
    }"""))
    val updates = java.util.concurrent.CopyOnWriteArrayList<JSONObject>()
    @Volatile var created = false
    fun handle(method: String, params: JSONObject): JSONObject {
        val id = params.text("id")
        return when (method) {
            "cron.list" -> obj("jobs" to JSONArray(jobs.values.toList()), "total" to jobs.size, "hasMore" to false)
            "cron.get" -> obj("job" to jobs.getValue(id))
            "cron.status" -> obj("enabled" to true, "triggersEnabled" to true, "jobs" to jobs.size)
            "cron.runs" -> obj("entries" to JSONArray().put(obj(
                "jobId" to "linen", "agentId" to "juniper", "runId" to "weave", "runAtMs" to 1800000000000L,
                "ts" to 1800000002300L, "durationMs" to 2300, "status" to "ok", "deliveryStatus" to "not-requested",
                "summary" to "Two fabrics in stock.")))
            "cron.history" -> {
                check(id == "linen" && params.text("runId") == "weave")
                obj("jobId" to id, "messages" to JSONArray().put(obj(
                    "timestamp" to 1800000002000L, "role" to "assistant", "content" to "Ivory and pearl are available.")))
            }
            "cron.add" -> {
                check(params.text("agentId") == "juniper" && params.opt("enabled") == false)
                check(params.child("delivery").text("mode") == "none")
                check(!created)
                created = true
                jobs["paper"] = JSONObject(params.toString()).put("id", "paper").put("configRevision", "1").put("state", obj())
                obj("id" to "paper")
            }
            "cron.update" -> {
                val job = jobs.getValue(id)
                check(params.text("expectedConfigRevision") == job.text("configRevision"))
                val patch = params.getJSONObject("patch")
                check(patch.length() == 1 && (patch.has("name") || patch.opt("enabled") == false))
                for (key in patch.keys()) job.put(key, patch.get(key))
                updates.add(patch)
                job.put("configRevision", (updates.size + 1).toString())
                obj("updated" to true)
            }
            else -> error("Unexpected schedule request")
        }
    }
}
