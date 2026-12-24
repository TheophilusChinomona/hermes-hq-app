package com.hqbot.android

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.core.content.FileProvider
import androidx.core.app.ActivityOptionsCompat
import java.io.File

/**
 * Replace just the destination picker for W28. The app still draws the restored face, encodes its PNG
 * and writes it with ContentResolver. Nothing is shared with a picker, the gallery or another package.
 */
internal class DashboardPngPicker(private val context: Context) : ActivityResultRegistryOwner {
    private val target = File.createTempFile("tiles-qa-", ".png", File(context.cacheDir, "exports").apply {
        check(isDirectory || mkdirs())
    })
    private val uri by lazy { FileProvider.getUriForFile(context, context.packageName + ".files", target) }
    @Volatile private var allowed = false
    @Volatile private var launches = 0

    override val activityResultRegistry: ActivityResultRegistry = object : ActivityResultRegistry() {
        override fun <I, O> onLaunch(
            requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?
        ) {
            val intent = contract.createIntent(context, input)
            check(allowed && launches == 0 && intent.action == Intent.ACTION_CREATE_DOCUMENT)
            check(intent.type == "image/png" && intent.getStringExtra(Intent.EXTRA_TITLE) == "Print editions.png")
            allowed = false
            launches++
            Handler(Looper.getMainLooper()).post {
                check(dispatchResult(requestCode, Activity.RESULT_OK, Intent().setData(uri)))
            }
        }
    }

    @Composable fun Provide(content: @Composable () -> Unit) {
        CompositionLocalProvider(LocalActivityResultRegistryOwner provides this) { content() }
    }

    fun allowSave() {
        check(!allowed && launches == 0 && target.length() == 0L)
        allowed = true
    }

    fun verifyPng() {
        check(launches == 1 && !allowed)
        val bytes = target.readBytes()
        check(bytes.take(8) == listOf(137, 80, 78, 71, 13, 10, 26, 10).map { it.toByte() })
        val image = requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
        try {
            check(image.width == image.height && image.width > 32)
            val background = image.getPixel(0, 0)
            check((0 until image.height step 3).any { y ->
                (0 until image.width step 3).any { x -> image.getPixel(x, y) != background }
            }) { "The PNG contains only a blank tile" }
        } finally {
            image.recycle()
        }
    }

    fun dispose() {
        check(target.delete() || !target.exists())
    }
}
