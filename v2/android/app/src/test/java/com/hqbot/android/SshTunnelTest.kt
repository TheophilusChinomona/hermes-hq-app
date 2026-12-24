package com.hqbot.android

import com.jcraft.jsch.JSch
import kotlinx.coroutines.runBlocking
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.apache.sshd.common.keyprovider.KeyPairProvider
import org.apache.sshd.common.session.Session
import org.apache.sshd.common.util.net.SshdSocketAddress
import org.apache.sshd.server.SshServer
import org.apache.sshd.server.forward.RejectAllForwardingFilter
import org.apache.sshd.server.forward.TcpForwardingFilter
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.security.KeyPairGenerator
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** A single loopback-only SSH server, an in-memory host identity, and a disposable fictional Hermes dashboard.
 * No host keys, files, users or known_hosts are read from the developer machine.
 */
class SshTunnelTest {
    @Test fun targetsAreSpecificComputersAndDashboardPorts() {
        val target = SshTarget.checked("example.local", 22, "alex", 9119)
        assertEquals(target, SshTarget.parse(target.json()))
        assertEquals("ssh://alex@example.local/9119", target.address)
        assertEquals("http://hq-ssh.invalid:9119", target.base)
        assertEquals("ssh://alex@[::1]:2222/8080", SshTarget.checked("[::1]", 2222, "alex", 8080).address)
        for (host in listOf("", "https://hq.example", "alice@test", "example.test:22", "../folder", SSH_VIRTUAL_HOST, "x\nx"))
            assertThrows(GatewayError::class.java) { SshTarget.checked(host, 22, "alex", 9119) }
        assertThrows(GatewayError::class.java) { SshTarget.checked("test", 22, "", 9119) }
        assertThrows(GatewayError::class.java) { SshTarget.checked("test", 22, "alex", 22) }
        assertThrows(GatewayError::class.java) { SshTarget.checked("test", 0, "alex", 9119) }
        assertThrows(GatewayError::class.java) { SshSignIn(target, "", "", "fictional") }
        assertThrows(GatewayError::class.java) { gatewayAddress(target.base) }
    }

    @Test fun publicDeviceKeyCanBeLoadedByTheAndroidSshClient() {
        val key = DeviceKey.generate()
        assertTrue(key.publicLine.startsWith("ssh-ed25519 "))
        assertFalse(key.publicLine.contains("PRIVATE"))
        val client = JSch()
        client.addIdentity("fixture", key.pem.toByteArray(), null, null)
        assertEquals(1, client.identityNames.size)
        client.removeAllIdentity()
    }

    @Test(timeout = 60000) fun untrustedHostNeverGetsCredentialsAndVerifiedServerCarriesHttpAndWebSocket() = runBlocking {
        val dashboard = MockWebServer()
        dashboard.start(InetAddress.getByName("127.0.0.1"), 0)
        val site = MockWebServer()
        site.start(InetAddress.getByName("127.0.0.1"), 0)
        val ssh = SshServer.setUpDefaultServer()
        val authentications = AtomicInteger(0)
        ssh.host = "127.0.0.1"
        ssh.port = 0
        ssh.keyPairProvider = KeyPairProvider.wrap(KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair())
        ssh.setPasswordAuthenticator { user, password, _ ->
            authentications.incrementAndGet()
            user == "fictional" && password == "only-inside-this-test"
        }
        ssh.forwardingFilter = object : RejectAllForwardingFilter() {
            override fun canConnect(type: TcpForwardingFilter.Type, address: SshdSocketAddress, session: Session): Boolean =
                address.hostName == "127.0.0.1" && address.port in listOf(dashboard.port, site.port)
        }
        ssh.start()
        try {
            val destination = SshTarget.checked("127.0.0.1", ssh.port, "fictional", dashboard.port)
            val actual = inspectSshHost(destination)
            assertTrue(actual.startsWith("SHA256:"))
            val refused = SshSignIn(destination, sshFingerprint(byteArrayOf(2, 1)), "", "only-inside-this-test")
            assertThrows(GatewayError::class.java) { refused.open().disconnect() }
            assertEquals(0, authentications.get())
            val login = SshSignIn(destination, actual, "", "only-inside-this-test")
            val html = "<script>window.__HERMES_SESSION_TOKEN__ = \"fictional-local-run\"</script>"
            dashboard.enqueue(MockResponse().setBody(html))
            dashboard.enqueue(MockResponse().setBody("""{"provider":"loopback","user_id":"local"}"""))
            val credentials = signIntoDashboard(login, "", "")
            assertFalse(credentials.has("token"))
            assertEquals("local", credentials.text("user"))
            fun next() = checkNotNull(dashboard.takeRequest(3, TimeUnit.SECONDS))
            val root = next()
            assertEquals("/", root.path)
            assertEquals("127.0.0.1:" + dashboard.port, root.getHeader("Host"))
            assertEquals("Bearer fictional-local-run", next().getHeader("Authorization"))
            assertEquals(1, authentications.get())
            val route = SshTunnel(SshSignIn.parse(credentials.child("ssh")))
            route.use { tunnel ->
                val http = GatewayHttp(destination.base, credentials, tunnel.client) { fail("Local run tokens must never be saved.") }
                dashboard.enqueue(MockResponse().setBody(html))
                dashboard.enqueue(MockResponse().setBody("""{"ok":true}"""))
                assertTrue(http.request("/api/fixture").getBoolean("ok"))
                assertEquals("/", next().path)
                assertEquals("/api/fixture", next().path)
                dashboard.enqueue(MockResponse().setBody(html))
                dashboard.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) {
                        webSocket.send("""{"method":"event","params":{"type":"gateway.ready","payload":{}}}""")
                    }
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, "Done") }
                }))
                HermesSocket(http, "default", {}, {}).use { socket -> socket.connect() }
                assertEquals("/", next().path)
                val upgrade = next()
                assertEquals("/api/ws", upgrade.requestUrl?.encodedPath)
                assertEquals("fictional-local-run", upgrade.requestUrl?.queryParameter("token"))
                assertNull(upgrade.requestUrl?.queryParameter("ticket"))
                assertEquals(2, authentications.get())
                // The reader is bound to the current transport. No extra logins, cookies, redirects or listeners.
                assertThrows(IllegalArgumentException::class.java) { tunnel.development(dashboard.port) }
                assertThrows(IllegalArgumentException::class.java) { tunnel.development(ssh.port) }
                val page = tunnel.development(site.port)
                site.enqueue(MockResponse().setHeader("Content-Type", "text/html; charset=utf-8")
                    .setHeader("Set-Cookie", "theme=fiction").setBody("<h1>Studio</h1>"))
                site.enqueue(MockResponse().setResponseCode(302).setHeader("Location", "https://example.invalid/"))
                site.enqueue(MockResponse().setHeader("Content-Type", "text/css").setBody("p { color: teal; }"))
                assertEquals("<h1>Studio</h1>", page.get("/app?sample=1")!!.bytes.decodeToString())
                val asset = checkNotNull(site.takeRequest(3, TimeUnit.SECONDS))
                assertEquals("127.0.0.1:" + site.port, asset.getHeader("Host"))
                assertEquals("/app?sample=1", asset.path)
                assertNull(asset.getHeader("Authorization"))
                assertNull(page.get("/move"))
                assertEquals("/move", site.takeRequest(3, TimeUnit.SECONDS)?.path)
                assertEquals("text/css", page.get("/style.css")?.mime)
                assertNull(site.takeRequest(3, TimeUnit.SECONDS)?.getHeader("Cookie"))
                assertEquals(3, site.requestCount)
                assertEquals(2, authentications.get())
                tunnel.close()
                assertNull(page.get("/app"))
                page.close()
                assertEquals(3, site.requestCount)
            }
        } finally {
            ssh.stop(true)
            dashboard.shutdown()
            site.shutdown()
        }
    }
}
