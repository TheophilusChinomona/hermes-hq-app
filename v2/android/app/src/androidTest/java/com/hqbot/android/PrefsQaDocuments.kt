package com.hqbot.android

import android.annotation.TargetApi
import android.app.Activity
import android.content.ContentProvider
import android.content.ContentResolver
import android.content.ContentValues
import android.content.ContextWrapper
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.ActivityOptionsCompat
import java.util.ArrayDeque
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/**
 * One unregistered provider, wrapped directly on API 29+. Only backup pages see
 * its resolver. No fallback to a device resolver, picker, file or persisted grant.
 * Both production launchers still consume their real activity-result contracts.
 */
@TargetApi(29)
internal class PrefsQaDocuments : ActivityResultRegistryOwner, AutoCloseable {
    private val document = Uri.parse("content://com.hqbot.android.prefsqa/fixture")
    private val steps = ArrayDeque<String>()
    private var imported: ByteArray? = null
    private var capture: FutureTask<ByteArray>? = null
    private var reader: ParcelFileDescriptor? = null
    @Volatile private var unexpected = false

    @Synchronized fun create(verified: Boolean) {
        settled()
        imported = null
        capture = null
        steps.addAll(listOf("create", "write"))
        if (verified) steps.add("read")
    }

    @Synchronized fun open(bytes: ByteArray) {
        settled()
        require(bytes.size in 1..4096)
        imported = bytes.copyOf()
        steps.addAll(listOf("open", "read"))
    }

    @Synchronized fun settled() {
        check(!unexpected && steps.isEmpty()) { "Unexpected or incomplete backup document operation" }
    }

    @Synchronized fun exported(): ByteArray {
        settled()
        return checkNotNull(capture).get(5, TimeUnit.SECONDS).copyOf()
    }

    @Synchronized private fun requireStep(step: String) {
        if (steps.pollFirst() != step) {
            unexpected = true
            error("Unplanned backup document operation")
        }
    }

    override val activityResultRegistry: ActivityResultRegistry = object : ActivityResultRegistry() {
        override fun <I, O> onLaunch(
            requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?,
        ) {
            // A request from any other contract fails closed. Never delegate a launch.
            val action: ActivityResultContract<*, *> = contract
            when (action) {
                is ActivityResultContracts.CreateDocument -> requireStep("create")
                is ActivityResultContracts.OpenDocument -> requireStep("open")
                else -> requireStep("unexpected")
            }
            check(dispatchResult(requestCode, Activity.RESULT_OK, Intent().setData(document)))
        }
    }

    private val provider = object : ContentProvider() {
        override fun onCreate() = true
        override fun getType(uri: Uri) = "application/json"
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
            selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = error("Unexpected query")
        override fun insert(uri: Uri, values: ContentValues?): Uri? = error("Unexpected insert")
        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = error("Unexpected delete")
        override fun update(uri: Uri, values: ContentValues?, selection: String?,
            selectionArgs: Array<out String>?): Int = error("Unexpected update")
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor = pipe(uri, mode)
    }

    @Synchronized private fun pipe(uri: Uri, mode: String): ParcelFileDescriptor {
        check(uri == document)
        if (mode == "r") {
            requireStep("read")
            val bytes = imported ?: exported()
            // Each tiny fictional document fits in a single pipe buffer.
            require(bytes.size in 1..4096)
            val (source, sink) = ParcelFileDescriptor.createPipe()
            try {
                ParcelFileDescriptor.AutoCloseOutputStream(sink).use { it.write(bytes) }
                return source
            } catch (failure: Throwable) {
                source.close()
                throw failure
            }
        }
        check(mode == "wt")
        requireStep("write")
        val (source, sink) = ParcelFileDescriptor.createPipe()
        reader = source
        val transfer = FutureTask<ByteArray> {
            ParcelFileDescriptor.AutoCloseInputStream(source).use { it.readBytes() }
        }
        capture = transfer
        Thread(transfer, "prefsqa-document").apply { isDaemon = true }.start()
        return sink
    }

    @Composable fun Provide(model: HqModel, content: @Composable () -> Unit) {
        val context = LocalContext.current
        val local = remember(context) {
            object : ContextWrapper(context) {
                private val resolver = ContentResolver.wrap(this@PrefsQaDocuments.provider)
                override fun getContentResolver(): ContentResolver = resolver
            }
        }
        val onBackup = model.nav.page == "backup-reset" || model.nav.page == BOT_BACKUP
        CompositionLocalProvider(
            LocalActivityResultRegistryOwner provides this,
            LocalContext provides (if (onBackup) local else context),
            content = content,
        )
    }

    @Synchronized override fun close() {
        reader?.close()
        capture?.cancel(true)
        imported = null
        capture = null
    }
}
