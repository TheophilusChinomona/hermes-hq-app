package com.hqbot.android.groups

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Device only. No drafts, member bindings, prompt signatures or read marks enter ui_meta.
 * Demo never constructs this storage. No file or alias includes a room or account name. */
internal class GroupFiles(context: Context, account: String) : GroupStorage {
    private val accountHash = sha(account)
    private val root = File(context.noBackupFilesDir, "hq-groups/$accountHash")
    private val alias = "hq.groups.v1.$accountHash"

    fun forget() = synchronized(fileLock) {
        check(!root.exists() || root.deleteRecursively())
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (store.containsAlias(alias)) store.deleteEntry(alias)
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(spec)
            generateKey()
        }
    }

    override suspend fun read(id: String): RoomBook? = withContext(Dispatchers.IO) {
        synchronized(fileLock) {
            val file = AtomicFile(File(root, sha(id)))
            val bytes = try {
                file.readFully()
            } catch (_: java.io.FileNotFoundException) {
                if (file.baseFile.exists()) refuse(STORAGE_ERROR)
                return@synchronized null
            }
            requireGroup(bytes.size > 28, STORAGE_ERROR)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
            cipher.updateAAD(id.toByteArray())
            val data = cipher.doFinal(bytes, 12, bytes.size - 12)
            RoomBook.read(JSONObject(String(data, Charsets.UTF_8)))
        }
    }

    override suspend fun write(id: String, value: RoomBook) {
        withContext(Dispatchers.IO) {
            synchronized(fileLock) {
                requireGroup(root.isDirectory || root.mkdirs(), STORAGE_ERROR)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key())
                cipher.updateAAD(id.toByteArray())
                val payload = cipher.doFinal(value.stored().toString().toByteArray())
                requireGroup(cipher.iv.size == 12, STORAGE_ERROR)
                val file = AtomicFile(File(root, sha(id)))
                val output = file.startWrite()
                try {
                    output.write(cipher.iv)
                    output.write(payload)
                    file.finishWrite(output)
                } catch (e: Exception) {
                    file.failWrite(output)
                    throw e
                }
            }
        }
    }

    companion object {
        private val fileLock = Any()
    }
}

internal const val STORAGE_ERROR = "HQ couldn’t open the protected group history on this device. Refresh before sending."
