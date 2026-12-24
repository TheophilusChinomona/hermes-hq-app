package com.hqbot.android.tilecreation

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.io.RandomAccessFile
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Optional default for a production host. One key per account, authenticated record names, no backup.
 * Close the owning Tiles host before calling eraseOnSignOut. A host with its own encrypted CAS store
 * may pass that to TileCreationHost instead. No prompt, file, permission or credential is stored here.
 */
class AndroidTileCreationStore(context: Context, accountId: String) : TileCreationStore {
    private val namespace = "hq.tilecreation." + digest(accountId.also { require(it.isNotBlank()) })
    private val directory = File(context.applicationContext.noBackupFilesDir, namespace)
    @Volatile private var retired = false

    private companion object {
        val processLock = Any()
        val namePattern = Regex("""hq\.tilecreation\.v1\.[0-9a-f]{64}""")
        const val KEYSTORE = "AndroidKeyStore"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val LIMIT = 800_000L
    }

    private fun keys() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun key(create: Boolean): SecretKey {
        val ring = keys()
        if (ring.containsAlias(namespace)) return ring.getKey(namespace, null) as SecretKey
        check(create)
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(namespace, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private fun <T> locked(block: () -> T): T = synchronized(processLock) {
        check(!retired)
        check(directory.isDirectory || directory.mkdirs() || directory.isDirectory)
        RandomAccessFile(File(directory, "journal.lock"), "rw").use { lock ->
            lock.channel.lock().use { block() }
        }
    }

    private fun readLocked(name: String): String? {
        require(namePattern.matches(name))
        val path = File(directory, name)
        val input = try {
            AtomicFile(path).openRead()
        } catch (missing: FileNotFoundException) {
            if (path.exists() || File(directory, "$name.bak").exists() || !directory.canRead()) throw missing
            return null
        }
        val raw = input.use { stream ->
            val length = stream.channel.size()
            check(length in 29L..LIMIT)
            val bytes = ByteArray(length.toInt())
            var offset = 0
            while (offset < bytes.size) {
                val count = stream.read(bytes, offset, bytes.size - offset)
                check(count > 0)
                offset += count
            }
            check(stream.read() == -1)
            bytes
        }
        check(raw[0] == 1.toByte())
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, raw, 1, 12))
        cipher.updateAAD(name.toByteArray())
        return cipher.doFinal(raw, 13, raw.size - 13).decodeToString(throwOnInvalidSequence = true)
    }

    override suspend fun read(key: String): String? = withContext(Dispatchers.IO) {
        if (!directory.exists() && !retired) null else locked { readLocked(key) }
    }

    override suspend fun compareAndSet(key: String, expected: String?, replacement: String?): Boolean =
        withContext(Dispatchers.IO) {
            locked {
                if (readLocked(key) != expected) return@locked false
                val file = AtomicFile(File(directory, key))
                if (replacement == null) {
                    file.delete()
                } else {
                    val cipher = Cipher.getInstance(TRANSFORMATION)
                    cipher.init(Cipher.ENCRYPT_MODE, this@AndroidTileCreationStore.key(true))
                    cipher.updateAAD(key.toByteArray())
                    check(cipher.iv.size == 12)
                    val encrypted = cipher.doFinal(replacement.toByteArray())
                    check(encrypted.size + 13 <= LIMIT)
                    val output = file.startWrite()
                    try {
                        output.write(1)
                        output.write(cipher.iv)
                        output.write(encrypted)
                        output.fd.sync()
                        file.finishWrite(output)
                    } catch (failure: Throwable) {
                        file.failWrite(output)
                        throw failure
                    }
                }
                // AtomicFile can report some filesystem failures only through the resulting contents.
                check(readLocked(key) == replacement)
                true
            }
        }

    suspend fun eraseOnSignOut() = withContext(Dispatchers.IO) {
        locked {
            val ring = keys()
            if (ring.containsAlias(namespace)) ring.deleteEntry(namespace)
            val files = directory.listFiles() ?: error(STORE_ERROR)
            files.filter { it.name.startsWith("hq.tilecreation.v1.") }.forEach { check(it.delete()) }
            retired = true
        }
    }
}
