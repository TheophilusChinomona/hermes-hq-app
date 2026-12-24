package com.hqbot.android

import android.app.Application
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

/**
 * Also driven across process and package replacements by scripts/check-upgrade.sh.
 * Both accounts use the same profile, chat ID, and input ID. Nothing may fall through
 * to another account or the app's actual directory. Only the fixture record tree survives.
 */
@RunWith(AndroidJUnit4::class)
class UpgradeDeviceTest {
    private val args = InstrumentationRegistry.getArguments()
    private val phase = args.getString("upgradePhase", "self")
    private val namespace = "upgrade-test-" + when (phase) {
        "self" -> UUID.randomUUID().toString()
        else -> UUID.fromString(requireNotNull(args.getString("upgradeId"))).toString()
    }
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val vault = Vault(app)
    private val requests = AtomicInteger()
    private val client = OkHttpClient.Builder().addInterceptor {
        requests.incrementAndGet()
        throw IOException("Offline upgrade fixture")
    }.build()
    private val disk = object : LocalStore {
        private fun name(key: String) = "$namespace/$key"
        override fun read(key: String) = vault.read(name(key))
        override fun write(key: String, data: JSONObject) = vault.write(name(key), data)
        override fun remove(key: String) = vault.remove(name(key))
        override fun readBinary(key: String) = vault.readBinary(name(key))
        override fun writeBinary(key: String, data: ByteArray) = vault.writeBinary(name(key), data)
        override fun removeAccount(account: String) = error("Unexpected account removal")
        override fun removeHistory(account: String, legacy: Collection<String>) = error("Unexpected history removal")
    }
    private val gateways = listOf("maple", "cedar")
    private val thread = "7:defaultroom"
    private fun seed() {
        check(disk.read("directory") == null)
        val accounts = JSONArray()
        for (key in gateways) {
            accounts.put(obj("id" to key, "name" to key, "engine" to "HERMES",
                "base" to "https://$key.invalid"))
            val chat = obj("id" to "room", "profile" to "default", "title" to "Gallery $key")
            disk.write("$key/prefs", obj("offline" to true, "resumeLastChat" to true, "lastConversation" to
                obj("bot" to "default", "chat" to "room"), "theme" to if (key == "cedar") "dark" else "light",
                "pins" to JSONArray(listOf("bots", "tasks", "more")), "localFutureField" to key))
            disk.write("$key/roster", obj("bots" to JSONArray().put(obj("name" to "default", "display_name" to key)),
                "threads" to JSONArray().put(chat)))
            disk.write("$key/history/$thread", obj("thread" to chat, "messages" to JSONArray()
                .put(obj("role" to "user", "content" to "Tour $key", "id" to "first"))
                .put(obj("role" to "assistant", "content" to "Studio $key", "id" to "second"))))
            disk.write("$key/draft/$thread", obj("text" to "Keep $key", "input" to "held", "quote" to "Light $key"))
            disk.write("$key/unconfirmed", obj("items" to JSONArray().put(obj("chat" to chat,
                "draft" to obj("text" to "Review $key", "uncertain" to true, "input" to "unsure"),
                "created" to System.currentTimeMillis()))))
        }
        disk.write("directory", obj("current" to gateways.first(), "accounts" to accounts))
    }

    /** This test APK also runs against the build from before LinkedWorkspace.
     * Select the installed constructor. A direct Kotlin default-argument call
     * would require the newer synthetic signature even in the seed phase. */
    private fun offlineModel(): HqModel {
        val required = listOf(Application::class.java, LocalStore::class.java,
            OkHttpClient::class.java, okhttp3.WebSocket.Factory::class.java)
        val constructor = HqModel::class.java.constructors.single { ctor ->
            val types = ctor.parameterTypes.toList()
            types.take(4) == required && (types.size == 4 || types.size == 5 &&
                types.last().name == "com.hqbot.android.LinkedWorkspace")
        }
        val args = arrayOfNulls<Any>(constructor.parameterTypes.size)
        args[0] = app
        args[1] = disk
        args[2] = client
        args[3] = client
        return constructor.newInstance(*args) as HqModel
    }

    private suspend fun launch(key: String, changed: Boolean, edit: Boolean) {
        val store = ViewModelStore()
        val original = requireNotNull(disk.read("directory"))
        disk.write("directory", original.put("current", key))
        val model = withContext(Dispatchers.Main) {
            ViewModelProvider(store, object : ViewModelProvider.Factory {
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    modelClass.cast(offlineModel())!!
            })[HqModel::class.java].also { it.foreground(true) }
        }
        try {
            withTimeout(9000) {
                while (!withContext(Dispatchers.Main) {
                    model.link == LinkState.OFFLINE && model.chat != null && !model.draft().empty
                }) delay(40)
            }
            withContext(Dispatchers.Main) {
                assertEquals(gateways, model.accounts.map { it.key })
                assertEquals(key, model.account?.key)
                assertEquals("default", model.bots.single().key)
                assertEquals(thread, model.threads.single().key)
                assertEquals(thread, model.selected?.key)
                assertEquals(listOf("Tour $key", "Studio $key"), model.chat!!.rows.map { it.text })
                assertEquals(if (changed) "Edited $key" else "Keep $key", model.draft().text)
                assertEquals("Light $key", model.draft().quote)
                assertEquals("held", model.draft().input)
                assertEquals("Review $key", model.unconfirmed.values.single().draft.text)
                assertEquals(key, model.prefs.text("localFutureField"))
                assertTrue(model.sending.isEmpty())
                assertTrue(model.pins.contains("tasks"))
                if (edit) model.edit(Draft.parse(model.draft().json().put("text", "Edited $key")))
                model.foreground(false)
            }
            if (edit) withTimeout(6000) {
                while (disk.read("$key/draft/$thread")?.text("text") != "Edited $key") delay(40)
            }
        } finally {
            withContext(Dispatchers.Main) { store.clear() }
        }
    }

    @Test fun isolatedAccountsSurviveUpgradeRestartAndRollback() = runBlocking {
        try {
            when (phase) {
                "seed", "self" -> {
                    seed()
                    for (key in gateways) launch(key, changed = false, edit = false)
                    if (phase == "self") {
                        launch("maple", changed = false, edit = true)
                        launch("cedar", changed = false, edit = false)
                        launch("maple", changed = true, edit = false)
                    }
                }
                "upgrade" -> {
                    launch("maple", changed = false, edit = true)
                    launch("cedar", changed = false, edit = false)
                }
                "reopen", "rollback" -> {
                    launch("cedar", changed = false, edit = false)
                    launch("maple", changed = true, edit = false)
                }
                "cleanup" -> vault.removeAccount(namespace)
                else -> error("Unexpected phase")
            }
            assertEquals(0, requests.get())
        } finally {
            client.dispatcher.cancelAll()
            client.connectionPool.evictAll()
            if (phase == "self") vault.removeAccount(namespace)
        }
    }
}
