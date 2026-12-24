package com.hqbot.android.clawvoice

import org.json.JSONObject

internal fun fictionalOwner(grants: Set<String> = voiceReadScopes.keys + voiceWriteScopes.keys) =
    VoiceOwner("studio", "wren", listOf("wren", "ivy"), readOnly = false, demo = false, grants = grants)

internal class VoiceFixture(val owner: VoiceOwner = fictionalOwner()) {
    var connected = true
    var clock = 5_000L
    val reads = mutableListOf<VoiceRead>()
    val requests = mutableListOf<ReviewedVoice>()
    val replies = mutableMapOf(
        VoiceRead.Config to JSONObject("""{
            "hash":"v1","valid":true,"sourceConfig":{
                "tts":{"auto":"inbound","provider":"studio","persona":"soft"},
                "talk":{"provider":"studio","speechLocale":"en-US","realtime":{
                    "provider":"studio","model":"vivid","speakerVoice":"ash","mode":"realtime","brain":"agent-consult"
                }}
            }
        }"""),
        VoiceRead.Speech to JSONObject("""{
            "enabled":true,"auto":"inbound","provider":"studio","persona":"soft","fallbackProviders":["system"],
            "providerStates":[{"id":"studio","label":"Studio Speech","configured":true},
                {"id":"system","configured":true},{"id":"quiet","configured":false}],
            "personas":[{"id":"soft","label":"Soft","provider":"studio","description":"A calm voice"},
                {"id":"bright","label":"Bright","provider":"studio"}]
        }"""),
        VoiceRead.Talk to JSONObject("""{"config":{"talk":{"provider":"studio","speechLocale":"en-US",
            "realtime":{"provider":"studio","model":"vivid","speakerVoice":"ash"}}}}"""),
        VoiceRead.Catalog to JSONObject("""{
            "modes":["realtime","stt-tts","transcription"],
            "realtime":{"activeProvider":"studio","ready":true,"providers":[
                {"id":"studio","label":"Studio Live","configured":true,"models":["vivid","mini"],
                 "defaultModel":"vivid","voices":["sage","ash","cedar"],"activeVoices":["ash","sage"],
                 "voicesByModel":{"vivid":["ash","cedar"],"mini":["sage"]},
                 "modes":["realtime"],"transports":["gateway-relay"],"supportsBargeIn":true},
                {"id":"sky","configured":true,"models":["blue"],"voices":["mist","rain"]}
            ]},
            "speech":{"activeProvider":"studio","providers":[{"id":"studio","configured":true},{"id":"system"}]},
            "transcription":{"ready":false,"providers":[{"id":"quiet","configured":false,"defaultModel":"small"}]}
        }"""),
        VoiceRead.Live to JSONObject("""{"provider":"studio","voice":"ash","sessionId":"call-1"}"""),
        VoiceRead.Wake to JSONObject("""{"triggers":["Hey Wren","Hello, studio"]}"""),
        VoiceRead.Routing to JSONObject("""{"config":{"mode":"default","agentId":"ivy"}}"""),
    )
    val config: JSONObject get() = replies.getValue(VoiceRead.Config)
    val source: JSONObject get() = config.getJSONObject("sourceConfig")
    var beforeRead: suspend (VoiceRead) -> Unit = {}
    var send: suspend (ReviewedVoice) -> JSONObject = { error("Unexpected voice write") }
    val link = VoiceLink(owner, { connected }, { method ->
        reads.add(method)
        beforeRead(method)
        replies.getValue(method)
    }, { request ->
        requests.add(request)
        send(request)
    })
    val session = ReviewedVoice.Session(link) { clock }
    val state get() = session.state.value
    val draft get() = requireNotNull(state.draft)
    val base get() = requireNotNull(state.snapshot)

    suspend fun open(area: VoiceArea) {
        session.resume()
        session.refresh()
        session.open(base, area)
    }

    fun field(field: VoiceField, value: String) = session.setField(draft, field, value)
    fun text(value: String) = session.setText(draft, value)

    fun review(): VoiceReview {
        session.review(draft)
        return requireNotNull(state.review)
    }

    fun approved(): VoiceReview = review().also { session.acknowledge(it, true) }

    suspend fun wakeReview(): VoiceReview {
        open(VoiceArea.Wake)
        text("Hello Wren")
        return approved()
    }

    fun confirmWake(request: ReviewedVoice): JSONObject {
        val params = request.consume()
        replies[VoiceRead.Wake] = params
        return params
    }
}
