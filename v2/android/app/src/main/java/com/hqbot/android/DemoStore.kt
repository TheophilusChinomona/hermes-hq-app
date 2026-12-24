package com.hqbot.android

import org.json.JSONObject

/** A new process starts with a clean sample workspace, including its drafts and reply links.
 * Real accounts retain their normal encrypted storage. Configuration changes keep the view model. */
internal class DemoStore(private val store: LocalStore) : LocalStore {
    private val transient = mutableMapOf<String, String>()
    private fun sample(key: String) = '/' in key && Account.sample(key.substringBefore('/'))

    @Synchronized override fun read(key: String): JSONObject? =
        if (sample(key)) transient[key]?.let(::JSONObject) else store.read(key)

    @Synchronized override fun write(key: String, data: JSONObject) {
        if (sample(key)) transient[key] = data.toString() else store.write(key, data)
    }
    @Synchronized override fun readBinary(key: String) =
        if (sample(key)) super.readBinary(key) else store.readBinary(key)
    @Synchronized override fun writeBinary(key: String, data: ByteArray) {
        if (sample(key)) super.writeBinary(key, data) else store.writeBinary(key, data)
    }
    @Synchronized override fun remove(key: String) {
        if (sample(key)) transient.remove(key) else store.remove(key)
    }
    @Synchronized override fun removeHistory(account: String, legacy: Collection<String>) {
        if (Account.sample(account)) transient.keys.removeAll { it.startsWith("$account/history/") }
        else store.removeHistory(account, legacy)
    }
    @Synchronized override fun removeAccount(account: String) {
        if (Account.sample(account)) transient.keys.removeAll { it.startsWith("$account/") }
        else store.removeAccount(account)
    }
}
