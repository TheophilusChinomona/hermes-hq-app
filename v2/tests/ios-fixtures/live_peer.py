"""No audio or provider. Exchange real WebRTC data-channel messages with GPTLiveWebRTCTests."""
import asyncio
import json
from unittest.mock import patch

from aiohttp import web
from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription


async def session(request):
    state = request.app
    offer = await request.json()
    frameless = request.query.get("protocol") == "frameless_bidi"
    peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
    state["peers"].add(peer)
    state["log"].clear()

    @peer.on("connectionstatechange")
    def status():
        print(f"WebRTC peer {peer.connectionState}", flush=True)

    @peer.on("datachannel")
    def connected(channel):
        if channel.label != "oai-events":
            channel.close()
            return

        print("WebRTC peer opened the events channel", flush=True)

        def send(kind, **fields):
            channel.send(json.dumps({"type": kind, **fields}))

        @channel.on("message")
        def received(message):
            event = json.loads(message)
            state["log"].append(event)
            if event.get("type") == "session.close":
                send("session.closed", reason="close_requested", usage={"seconds": 3})

        send("session.started", session={"id": "sess_fake"})
        if frameless:
            send("input_transcript.added", item={"id": "item_fake_1", "type": "input_transcript", "text": "What's the weather?"}, start_ms=0, end_ms=900)
            send("delegation.created", item={"id": "del_fake", "type": "delegation", "target": "client"})
        else:
            send("session.input_transcript.delta", delta="What's the weather?", start_ms=0, end_ms=900)
            send("session.delegation.created", delegation={"id": "del_fake"})

    await peer.setRemoteDescription(RTCSessionDescription(sdp=offer["sdp"], type="offer"))
    # The simulator shares the Mac's loopback. Restrict ICE to that interface
    # so the fixture never advertises a VPN or LAN address to the test client.
    with patch("aioice.ice.get_host_addresses", return_value=["127.0.0.1"]):
        # Listen for the simulator's DTLS connection. A client handshake from
        # the loopback peer can reach the simulator before it installs the answer.
        answer = await peer.createAnswer()
        answer.sdp = answer.sdp.replace("a=setup:active", "a=setup:passive")
        await peer.setLocalDescription(answer)
    body = {"transport": {"type": "webrtc", "sdp": peer.localDescription.sdp}}
    if frameless:
        body["protocol"] = "frameless_bidi"
    return web.json_response(body)


async def log(request):
    return web.json_response(request.app["log"])


async def shutdown(app):
    await asyncio.gather(*(peer.close() for peer in app["peers"]))


if __name__ == "__main__":
    app = web.Application()
    app["peers"] = set()
    app["log"] = []
    app.router.add_post("/session", session)
    app.router.add_get("/log", log)
    app.on_shutdown.append(shutdown)
    web.run_app(app, host="127.0.0.1", port=9917, access_log=None)
