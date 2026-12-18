package com.parkrater.app.discord

import android.app.Activity
import com.discord.socialsdk.DiscordSocialSdkInit
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

import com.parkrater.app.BuildConfig

object DiscordSocialBridge {
    val DEFAULT_APPLICATION_ID: String = BuildConfig.DISCORD_APP_ID_STR

    const val STATUS_DISCONNECTED = 0
    const val STATUS_CONNECTING = 1
    const val STATUS_CONNECTED = 2
    const val STATUS_READY = 3
    const val STATUS_RECONNECTING = 4
    const val STATUS_DISCONNECTING = 5
    const val STATUS_HTTP_WAIT = 6

    interface AuthListener {
        fun onAuthTokenResult(
            ok: Boolean,
            accessToken: String,
            refreshToken: String,
            expiresIn: Int,
            error: String,
        )
    }

    interface ServiceListener {
        fun onStatusChanged(status: Int, error: Int, errorDetail: Int, username: String)
        fun onRefreshTokenResult(
            ok: Boolean,
            accessToken: String,
            refreshToken: String,
            expiresIn: Int,
            error: String,
        )
        fun onConnectTokenResult(ok: Boolean, error: String)
        fun onTokenExpired()
        fun onPresenceResult(ok: Boolean, error: String)
        fun onSdkLog(severity: Int, message: String)
    }

    private val sdkExecutor = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "DiscordSocialSdkThread").apply { isDaemon = true }
    }
    private var pumpTask: ScheduledFuture<*>? = null
    @Volatile
    private var loaded = false

    @Volatile
    var authListener: AuthListener? = null

    @Volatile
    var serviceListener: ServiceListener? = null

    private fun ensureLoaded() {
        if (loaded) return
        synchronized(this) {
            if (loaded) return
            // Charge d'abord la classe DiscordSocialSdkInit pour charger libdiscord_partner_sdk.so
            Class.forName(DiscordSocialSdkInit::class.java.name)
            System.loadLibrary("parkraterdiscord")
            loaded = true
        }
    }

    fun setEngineActivity(activity: Activity?) {
        if (activity == null) return
        try {
            ensureLoaded()
            DiscordSocialSdkInit.setEngineActivity(activity)
        } catch (_: Throwable) {
        }
    }

    fun startPump(appId: Long) {
        sdkExecutor.execute {
            try {
                ensureLoaded()
                nativeInit(appId)
                if (pumpTask == null || pumpTask?.isCancelled == true) {
                    pumpTask = sdkExecutor.scheduleWithFixedDelay(
                        {
                            try {
                                nativeRunCallbacks()
                            } catch (_: Throwable) {
                            }
                        },
                        100L,
                        100L,
                        TimeUnit.MILLISECONDS,
                    )
                }
            } catch (_: Throwable) {
            }
        }
    }

    fun stopPump() {
        sdkExecutor.execute {
            pumpTask?.cancel(false)
            pumpTask = null
        }
    }

    fun authorize(appId: Long) {
        startPump(appId)
        sdkExecutor.execute {
            try {
                ensureLoaded()
                nativeAuthorize(appId)
            } catch (t: Throwable) {
                authListener?.onAuthTokenResult(false, "", "", 0, t.message ?: "Erreur SDK Discord")
            }
        }
    }

    fun connectWithToken(appId: Long, accessToken: String) {
        startPump(appId)
        sdkExecutor.execute {
            try {
                ensureLoaded()
                nativeConnectWithToken(appId, accessToken)
            } catch (t: Throwable) {
                serviceListener?.onConnectTokenResult(false, t.message ?: "Erreur SDK Discord")
            }
        }
    }

    fun refreshToken(appId: Long, refreshToken: String) {
        startPump(appId)
        sdkExecutor.execute {
            try {
                ensureLoaded()
                nativeRefreshToken(appId, refreshToken)
            } catch (t: Throwable) {
                serviceListener?.onRefreshTokenResult(false, "", "", 0, t.message ?: "Erreur refresh Discord")
            }
        }
    }

    fun updatePresence(
        appId: Long,
        name: String,
        details: String,
        state: String,
        largeImage: String,
        largeText: String,
        smallImage: String,
        smallText: String,
        btn1Label: String,
        btn1Url: String,
        btn2Label: String,
        btn2Url: String,
        startMs: Long,
    ) {
        sdkExecutor.execute {
            try {
                ensureLoaded()
                nativeUpdatePresence(
                    appId,
                    name,
                    details,
                    state,
                    largeImage,
                    largeText,
                    smallImage,
                    smallText,
                    btn1Label,
                    btn1Url,
                    btn2Label,
                    btn2Url,
                    startMs,
                )
            } catch (t: Throwable) {
                serviceListener?.onPresenceResult(false, t.message ?: "Erreur mise à jour présence")
            }
        }
    }

    fun clearAndDisconnect() {
        sdkExecutor.execute {
            try {
                if (loaded) {
                    nativeClearPresence()
                    nativeDisconnect()
                }
            } catch (_: Throwable) {
            }
            pumpTask?.cancel(false)
            pumpTask = null
        }
    }

    @JvmStatic
    private external fun nativeInit(appId: Long)

    @JvmStatic
    private external fun nativeAuthorize(appId: Long)

    @JvmStatic
    private external fun nativeConnectWithToken(appId: Long, accessToken: String)

    @JvmStatic
    private external fun nativeRefreshToken(appId: Long, refreshToken: String)

    @JvmStatic
    private external fun nativeUpdatePresence(
        appId: Long,
        name: String,
        details: String,
        state: String,
        largeImage: String,
        largeText: String,
        smallImage: String,
        smallText: String,
        btn1Label: String,
        btn1Url: String,
        btn2Label: String,
        btn2Url: String,
        startMs: Long,
    )

    @JvmStatic
    private external fun nativeClearPresence()

    @JvmStatic
    private external fun nativeDisconnect()

    @JvmStatic
    private external fun nativeRunCallbacks()

    @JvmStatic
    @Suppress("unused")
    fun onNativeStatusChanged(status: Int, error: Int, errorDetail: Int, username: String) {
        serviceListener?.onStatusChanged(status, error, errorDetail, username)
    }

    @JvmStatic
    @Suppress("unused")
    fun onNativeTokenResult(
        isRefresh: Boolean,
        ok: Boolean,
        accessToken: String,
        refreshToken: String,
        expiresIn: Int,
        error: String,
    ) {
        if (isRefresh) {
            serviceListener?.onRefreshTokenResult(ok, accessToken, refreshToken, expiresIn, error)
        } else {
            authListener?.onAuthTokenResult(ok, accessToken, refreshToken, expiresIn, error)
        }
    }

    @JvmStatic
    @Suppress("unused")
    fun onNativeConnectTokenResult(ok: Boolean, error: String) {
        serviceListener?.onConnectTokenResult(ok, error)
    }

    @JvmStatic
    @Suppress("unused")
    fun onNativeTokenExpired() {
        serviceListener?.onTokenExpired()
    }

    @JvmStatic
    @Suppress("unused")
    fun onNativePresenceResult(ok: Boolean, error: String) {
        serviceListener?.onPresenceResult(ok, error)
    }

    @JvmStatic
    @Suppress("unused")
    fun onNativeSdkLog(severity: Int, message: String) {
        serviceListener?.onSdkLog(severity, message)
    }
}
