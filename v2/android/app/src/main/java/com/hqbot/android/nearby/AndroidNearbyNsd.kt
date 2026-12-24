package com.hqbot.android.nearby

import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RequiresApi
import java.util.concurrent.Executor

/** Created only for a foreground, user-initiated search. No sockets or multicast locks. */
internal class AndroidNearbyNsd(private val manager: NsdManager) :
    NearbyNsd<NsdServiceInfo>, NsdManager.DiscoveryListener {
    private val main = Handler(Looper.getMainLooper())
    private var search: NearbySearch<NsdServiceInfo>? = null
    private var retriedStop = false
    override val supportsUpdates = Build.VERSION.SDK_INT >= 34

    override fun start(search: NearbySearch<NsdServiceInfo>) {
        this.search = search
        manager.discoverServices(OPENCLAW_SERVICE, NsdManager.PROTOCOL_DNS_SD, this)
    }

    override fun stop() {
        search = null
        // The framework may already have removed a failed discovery listener.
        try {
            manager.stopServiceDiscovery(this)
        } catch (_: RuntimeException) {
            retryStop()
        }
    }

    private fun retryStop() {
        if (retriedStop) return
        retriedStop = true
        main.post { stop() }
    }

    override fun onDiscoveryStarted(serviceType: String) = Unit

    override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
        main.post { search?.finish(NearbyStatus.Unavailable) }
    }

    override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
        main.post { retryStop() }
    }

    override fun onDiscoveryStopped(serviceType: String) {
        main.post { search?.finish(NearbyStatus.Unavailable) }
    }

    private fun NsdServiceInfo.id(): NearbyId? {
        val name = serviceName ?: return null
        val handle = if (Build.VERSION.SDK_INT >= 33) network?.networkHandle else null
        return NearbyId(name, handle)
    }

    override fun onServiceFound(serviceInfo: NsdServiceInfo) {
        main.post {
            val id = serviceInfo.id() ?: return@post
            search?.found(serviceInfo.serviceType, id, serviceInfo)
        }
    }

    override fun onServiceLost(serviceInfo: NsdServiceInfo) {
        main.post {
            val id = serviceInfo.id() ?: return@post
            search?.lost(serviceInfo.serviceType, id)
        }
    }

    override fun resolve(service: NsdServiceInfo, publish: (NearbyGateway?) -> Unit): () -> Unit {
        val name = requireNotNull(service.serviceName)
        return if (Build.VERSION.SDK_INT >= 34) {
            val listener = Updates(name, publish)
            try {
                manager.registerServiceInfoCallback(service, Executor { main.post(it) }, listener)
            } catch (failure: RuntimeException) {
                listener.cancel()
                throw failure
            }
            listener::cancel
        } else {
            val listener = LegacyResolve(name, publish)
            try {
                @Suppress("DEPRECATION")
                manager.resolveService(service, listener)
            } catch (failure: RuntimeException) {
                listener.cancel()
                throw failure
            }
            listener::cancel
        }
    }

    // Android 26–33 has a single outstanding resolve slot and no cancellation API.
    // Detach the consumer on disposal even if the framework never replies.
    private inner class LegacyResolve(
        private val name: String,
        private var publish: ((NearbyGateway?) -> Unit)?,
    ) : NsdManager.ResolveListener {
        fun cancel() {
            publish = null
        }

        override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
            main.post {
                if (publish != null) search?.noteResolutionFailure()
                complete(null)
            }
        }

        override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
            main.post { complete(serviceInfo) }
        }

        private fun complete(info: NsdServiceInfo?) {
            val callback = publish ?: return
            cancel()
            callback(info?.gateway(name))
        }
    }

    @RequiresApi(34)
    private inner class Updates(
        private val name: String,
        private var publish: ((NearbyGateway?) -> Unit)?,
    ) : NsdManager.ServiceInfoCallback {
        fun cancel() {
            if (publish == null) return
            publish = null
            try {
                manager.unregisterServiceInfoCallback(this)
            } catch (_: RuntimeException) {
                // Registration may have failed before its callback reached the main thread.
            }
        }

        override fun onServiceUpdated(serviceInfo: NsdServiceInfo) {
            publish?.invoke(serviceInfo.gateway(name))
        }

        override fun onServiceLost() {
            publish?.invoke(null)
        }

        override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) {
            if (publish != null) search?.noteResolutionFailure()
            detached()
        }

        override fun onServiceInfoCallbackUnregistered() {
            detached()
        }

        private fun detached() {
            val callback = publish
            publish = null
            callback?.invoke(null)
        }
    }

    private fun NsdServiceInfo.gateway(expectedName: String): NearbyGateway? {
        if (serviceName != expectedName) return null
        return NearbyGateway.parse(serviceType, expectedName, attributes)
    }
}
