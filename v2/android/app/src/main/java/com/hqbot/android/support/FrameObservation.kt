package com.hqbot.android.support

import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.view.FrameMetrics
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

/** No listener exists until the user requests a performance reading. Never sample background frames. */
@Composable
internal fun ObserveSlowFrames(window: Window, log: InteractionLog) {
    if (!log.measuring || log.demo) return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(window, log, lifecycle) {
        val main = Handler(Looper.getMainLooper())
        var stop: (() -> Unit)? = null
        fun update() {
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                stop?.invoke()
                stop = null
            } else if (stop == null) {
                val record = log.observe()
                val worker = HandlerThread("HQ frame timing", android.os.Process.THREAD_PRIORITY_BACKGROUND)
                val listener = Window.OnFrameMetricsAvailableListener { _, frame, _ ->
                    val elapsed = frame.getMetric(FrameMetrics.TOTAL_DURATION)
                    if (elapsed >= InteractionLog.SLOW_NANOS && frame.getMetric(FrameMetrics.FIRST_DRAW_FRAME) != 1L) {
                        val now = SystemClock.uptimeMillis()
                        main.post { record(elapsed, now) }
                    }
                }
                try {
                    worker.start()
                    window.addOnFrameMetricsAvailableListener(listener, Handler(worker.looper))
                    stop = {
                        log.detach()
                        runCatching { window.removeOnFrameMetricsAvailableListener(listener) }
                        worker.quitSafely()
                    }
                } catch (_: RuntimeException) {
                    log.measure(false)
                    worker.quitSafely()
                }
            }
        }
        val observer = LifecycleEventObserver { _, _ -> update() }
        lifecycle.addObserver(observer)
        update()
        onDispose {
            lifecycle.removeObserver(observer)
            stop?.invoke()
        }
    }
}
