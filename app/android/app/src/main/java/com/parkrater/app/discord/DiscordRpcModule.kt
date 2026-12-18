package com.parkrater.app.discord

import android.content.Intent
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

class DiscordRpcModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        DiscordRpcService.statusListener = {
            emitStatus()
        }
    }

    override fun getName(): String = "DiscordRpcModule"

    override fun getConstants(): Map<String, Any> = mapOf(
        "defaultApplicationId" to DiscordSocialBridge.DEFAULT_APPLICATION_ID,
    )

    private fun buildStatusMap() = Arguments.createMap().apply {
        val hasSession = DiscordRpcService.hasSessionState ||
            DiscordRpcService.hasOAuthSession(reactContext)
        val uname = DiscordRpcService.lastUsername ?: DiscordRpcService.getSavedUsername(reactContext)
        val logsArr = Arguments.createArray().apply {
            if (DiscordRpcService.debugStreamingEnabled) {
                for (line in DiscordRpcService.getDebugLogs()) {
                    pushString(line)
                }
            }
        }
        putBoolean("running", DiscordRpcService.isRunning)
        putBoolean("connected", DiscordRpcService.isConnected)
        putBoolean("hasSession", hasSession)
        putString("username", uname)
        putString("error", DiscordRpcService.lastError)
        putString("warning", DiscordRpcService.lastWarning)
        putString("sdkState", DiscordRpcService.sdkStateName)
        putArray("debugLogs", logsArr)
    }

    private fun emitStatus() {
        try {
            if (!reactContext.hasActiveReactInstance()) return
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("discord_rpc:status", buildStatusMap())
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    @ReactMethod
    fun authorize(applicationId: String, promise: Promise) {
        val cleanAppId = applicationId.trim().ifBlank { DiscordSocialBridge.DEFAULT_APPLICATION_ID }
        val appIdLong = cleanAppId.toLongOrNull()
        if (appIdLong == null || appIdLong <= 0L) {
            promise.reject("E_DISCORD_APP_ID", "Application ID Discord invalide")
            return
        }

        val activity = currentActivity
        if (activity == null) {
            promise.reject("E_DISCORD_NO_ACTIVITY", "Activité Android indisponible")
            return
        }

        DiscordSocialBridge.setEngineActivity(activity)
        DiscordSocialBridge.authListener = object : DiscordSocialBridge.AuthListener {
            override fun onAuthTokenResult(
                ok: Boolean,
                accessToken: String,
                refreshToken: String,
                expiresIn: Int,
                error: String,
            ) {
                DiscordSocialBridge.authListener = null
                if (ok && accessToken.isNotBlank()) {
                    DiscordRpcService.saveOAuthTokens(
                        reactContext,
                        cleanAppId,
                        accessToken,
                        refreshToken,
                        expiresIn,
                    )
                    promise.resolve(true)
                } else {
                    promise.reject(
                        "E_DISCORD_AUTH",
                        error.ifBlank { "Autorisation Discord annulée ou refusée" },
                    )
                }
            }
        }
        DiscordRpcService.addDebugLog("Demande autorisation OAuth2 (appId=$cleanAppId)...")
        DiscordSocialBridge.authorize(appIdLong)
    }

    private fun Intent.putPresenceExtras(payload: ReadableMap) {
        putExtra(DiscordRpcService.EXTRA_NAME, payload.getString("name") ?: "Park Rater")
        putExtra(DiscordRpcService.EXTRA_DETAILS, payload.getString("details") ?: "")
        putExtra(DiscordRpcService.EXTRA_STATE, payload.getString("state") ?: "")
        putExtra(DiscordRpcService.EXTRA_LARGE_IMAGE, payload.getString("largeImage") ?: "")
        putExtra(DiscordRpcService.EXTRA_LARGE_TEXT, payload.getString("largeText") ?: "")
        putExtra(DiscordRpcService.EXTRA_SMALL_IMAGE, payload.getString("smallImage") ?: "")
        putExtra(DiscordRpcService.EXTRA_SMALL_TEXT, payload.getString("smallText") ?: "")
        putExtra(DiscordRpcService.EXTRA_BTN1_LABEL, payload.getString("btn1Label") ?: "")
        putExtra(DiscordRpcService.EXTRA_BTN1_URL, payload.getString("btn1Url") ?: "")
        putExtra(DiscordRpcService.EXTRA_BTN2_LABEL, payload.getString("btn2Label") ?: "")
        putExtra(DiscordRpcService.EXTRA_BTN2_URL, payload.getString("btn2Url") ?: "")
    }

    @ReactMethod
    fun start(
        applicationId: String,
        payload: ReadableMap,
        promise: Promise,
    ) {
        try {
            currentActivity?.let { DiscordSocialBridge.setEngineActivity(it) }
            val cleanAppId = applicationId.trim().ifBlank { DiscordSocialBridge.DEFAULT_APPLICATION_ID }
            val intent = Intent(reactContext, DiscordRpcService::class.java).apply {
                action = DiscordRpcService.ACTION_START
                putExtra(DiscordRpcService.EXTRA_APP_ID, cleanAppId)
                putPresenceExtras(payload)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(intent)
            } else {
                reactContext.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_DISCORD_START", e.message, e)
        }
    }

    @ReactMethod
    fun updatePresence(
        payload: ReadableMap,
        promise: Promise,
    ) {
        try {
            if (!DiscordRpcService.isRunning) {
                promise.resolve(false)
                return
            }
            val intent = Intent(reactContext, DiscordRpcService::class.java).apply {
                action = DiscordRpcService.ACTION_UPDATE_PRESENCE
                putPresenceExtras(payload)
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_DISCORD_UPDATE", e.message, e)
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        try {
            val intent = Intent(reactContext, DiscordRpcService::class.java).apply {
                action = DiscordRpcService.ACTION_STOP
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_DISCORD_STOP", e.message, e)
        }
    }

    @ReactMethod
    fun logout(promise: Promise) {
        try {
            DiscordRpcService.clearOAuthTokens(reactContext)
            if (DiscordRpcService.isRunning) {
                val intent = Intent(reactContext, DiscordRpcService::class.java).apply {
                    action = DiscordRpcService.ACTION_LOGOUT
                }
                reactContext.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_DISCORD_LOGOUT", e.message, e)
        }
    }

    @ReactMethod
    fun setDebugEnabled(enabled: Boolean, promise: Promise) {
        DiscordRpcService.debugStreamingEnabled = enabled
        promise.resolve(true)
    }

    @ReactMethod
    fun clearDebugLogs(promise: Promise) {
        DiscordRpcService.clearDebugLogs()
        promise.resolve(true)
    }

    @ReactMethod
    fun getStatus(promise: Promise) {
        promise.resolve(buildStatusMap())
    }
}
