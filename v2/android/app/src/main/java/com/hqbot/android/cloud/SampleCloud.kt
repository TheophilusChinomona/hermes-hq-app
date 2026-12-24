package com.hqbot.android.cloud

import java.math.BigDecimal
import org.json.JSONObject

/**
 * A separate memory-only workspace. This implementation has no transport, credentials,
 * vault, gateway callbacks or browser. The UI exercises the same review and state rules.
 */
internal class SampleCloud : CloudSource {
    private val catalog = parseCatalog(JSONObject(SAMPLE_TOOLS))
    private val studio = mutableListOf(
        example("atlas", "Atlas", MachineState.Running, "max", "sjc"),
        example("moss", "Moss", MachineState.Sleeping, "pro", "lhr"),
        example("birch", "Birch", MachineState.Stopped, "standard", "iad"),
        example("ember", "Ember", MachineState.Stopped, "standard", "nrt"),
    )
    private val harbor = mutableListOf<Agent>()
    private var second = false
    private var number = 1
    private var login: Login? = Login("sample-1")
    private val rows get() = if (second) harbor else studio
    private val waiting = mutableMapOf<String, Pair<Int, Agent?>>()
    private var created = 0
    var submissions = 0
        private set

    private fun example(id: String, name: String, state: MachineState, size: String, region: String): Agent {
        val rate = referenceSize(size)!!
        return Agent(
            id = id, name = name, state = state,
            health = if (state == MachineState.Running) Health.Up else Health.Down,
            address = "https://hq-fictional-$id.agents.nousresearch.com",
            size = size, memory = rate.memory * 1024, cpu = rate.cpus, disk = rate.disk,
            diskOffers = listOf(25, 50, 100, 150, 200), region = region, model = "Hermes",
            version = "0.23.5", updateAvailable = true, canUpdate = true, canGrow = true,
            canResize = true, envNames = listOf("LANG", "TZ"),
            team = if (state == MachineState.Sleeping) Team(true, listOf("Slack")) else Team(false),
            spend = Spend(monthly = rate.running * BigDecimal(30), spent = BigDecimal("3.24")),
        )
    }

    override suspend fun saved() = login
    override suspend fun signIn(previous: String?, other: Boolean): Login {
        checkCloud(previous == login?.id, Issue.Changed)
        if (other) second = !second
        return Login("sample-${++number}").also { login = it }
    }

    override suspend fun signOut(login: String) {
        checkLogin(login)
        this.login = null
    }

    override suspend fun checkLogin(login: String) {
        checkCloud(this.login?.id == login, Issue.Changed)
    }

    private fun put(next: Agent) {
        val index = rows.indexOfFirst { it.id == next.id }
        if (index == -1) rows.add(next) else rows[index] = next
    }

    private fun tick() {
        for (agent in rows.toList()) {
            val (left, result) = waiting[agent.id] ?: continue
            if (left > 0) {
                waiting[agent.id] = (left - 1) to result
            } else {
                waiting.remove(agent.id)
                if (result != null) put(result) else rows.removeAll { it.id == agent.id }
            }
        }
    }

    override suspend fun read(login: String, selected: String?): CloudView {
        checkLogin(login)
        tick()
        val directory = Directory(
            rows.toList(), if (second) "Harbor Workshop" else "Juniper Studio",
            AccountScope(login), if (second) BigDecimal("1.00") else BigDecimal("21.25"), false,
        )
        return CloudView(login, directory, catalog, directory.agent(selected)?.id)
    }

    fun open(agent: Agent): Agent {
        checkCloud(agent in rows && agent.ready, Issue.Unready)
        return agent.copy(state = MachineState.Running, health = Health.Up).also { put(it) }
    }

    override suspend fun webapp(login: String, agent: Agent): String = fail(Issue.Missing)

    override suspend fun submit(preview: Preview, value: String, valid: () -> Boolean) {
        checkLogin(preview.login)
        checkCloud(valid(), Issue.Expired)
        val args = preview.arguments(value)
        submissions++
        if (preview.change == Change.Create) {
            val size = args.getString("size")
            val region = (args.opt("region") as? String) ?: "iad"
            val ready = example("new-${++created}", preview.name, MachineState.Running, size, region)
            put(ready.copy(state = MachineState.Building, address = null, health = Health.Unknown))
            // List and detail rereads show provisioning. Check progress completes it.
            waiting[ready.id] = 2 to ready
            return
        }
        val agent = rows.singleOrNull { it.id == preview.agent?.id } ?: fail(Issue.Changed)
        fun progress(result: Agent?, stage: MachineState = MachineState.Changing) {
            put(agent.copy(state = stage, health = Health.Unknown))
            waiting[agent.id] = 1 to result
        }

        when (preview.change) {
            Change.Start -> {
                val result = if (agent.id == "ember") agent.copy(state = MachineState.Failed, health = Health.Down)
                else agent.copy(state = MachineState.Running, health = Health.Up)
                progress(result, MachineState.Starting)
            }
            Change.Stop -> progress(agent.copy(state = MachineState.Stopped, health = Health.Down))
            Change.Restart -> progress(agent.copy(state = MachineState.Running, health = Health.Up))
            Change.Destroy -> progress(null)
            Change.Rename -> put(agent.copy(name = args.getString("name")))
            Change.Resize -> {
                val size = args.getString("size")
                val rate = referenceSize(size) ?: fail(Issue.InvalidField)
                progress(agent.copy(
                    size = size, cpu = rate.cpus, memory = rate.memory * 1024,
                    disk = maxOf(agent.disk ?: 0, rate.disk),
                    spend = agent.spend.copy(monthly = rate.running * BigDecimal(30)),
                ))
            }
            Change.Grow -> progress(agent.copy(disk = args.getInt("disk_gb")))
            Change.Update -> progress(agent.copy(version = "0.24.0", updateAvailable = false))
            Change.Relay -> put(agent.copy(team = Team(args.getBoolean("enabled"))))
            Change.SetVariable -> {
                val name = preview.values.getValue("variable")
                progress(agent.copy(envNames = (agent.envNames + name).distinct().sorted()))
            }
            Change.RemoveVariable -> progress(agent.copy(envNames = agent.envNames - preview.values.getValue("variable")))
            Change.Create, Change.Wake, Change.WakeDesktop -> fail(Issue.Missing)
        }
    }
}

private const val SAMPLE_TOOLS = """
{
  "tools": [
    {"name":"agents","inputSchema":{"properties":{
      "action":{"enum":["list","status","cost_estimate"]},"agent_id":{"type":"string"}
    },"required":["action"]}},
    {"name":"team_gateway","inputSchema":{"properties":{
      "action":{"enum":["status"]},"agent_id":{"type":"string"}
    }}},
    {"name":"agent","inputSchema":{"properties":{
      "action":{"enum":["start","stop","restart","create","destroy","update_env","update_image","rename","set_feature","resize","grow_disk"]},
      "agent_id":{"type":"string"},"name":{"type":"string","maxLength":64},
      "size":{"type":"string","enum":["standard","pro","max"],"default":"standard"},
      "region":{"type":"string","enum":["iad","sjc","lhr","nrt","syd","gru"],"default":"iad"},
      "feature_key":{"type":"string","enum":["relay"]},"enabled":{"type":"boolean"},
      "env":{"type":"object","additionalProperties":{"type":"string"}},
      "deleted_keys":{"type":"array","items":{"type":"string"}},
      "disk_gb":{"type":"integer","exclusiveMinimum":0}
    },"required":["action"]}}
  ]
}
"""
