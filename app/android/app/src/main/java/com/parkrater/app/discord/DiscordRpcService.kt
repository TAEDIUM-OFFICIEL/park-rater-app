package com.parkrater.app.discord

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.parkrater.app.MainActivity
import com.parkrater.app.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

class DiscordRpcService : Service(), DiscordSocialBridge.ServiceListener {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val scheduler = Executors.newSingleThreadScheduledExecutor()

    private var retryTask: ScheduledFuture<*>? = null
    @Volatile private var sessionStartMs: Long = System.currentTimeMillis()
    @Volatile private var shouldRun = false
    @Volatile private var readyReceived = false
    @Volatile private var refreshing = false
    @Volatile private var lastPresenceHadImages = false
    private var retryDelayMs = 3000L
    private var wakeLock: PowerManager.WakeLock? = null

    private var applicationId: String = DiscordSocialBridge.DEFAULT_APPLICATION_ID
    private var accessToken: String = ""
    private var refreshToken: String = ""
    private var expiresAtMs: Long = 0L
    private var activityName: String = "Park Rater"
    private var details: String = "Joue au TCG · On vous conseille aussi !"
    private var stateText: String = "Gère son parc TCG"
    private var largeImage: String = "tcg"
    private var largeText: String = "Park Rater TCG"
    private var smallImage: String = "logo"
    private var smallText: String = "Park Rater"
    private var btn1Label: String = "Faire mon parc"
    private var btn1Url: String = "https://www.park-rater.com/tcg/parc"
    private var btn2Label: String = "Rejoindre notre Discord"
    private var btn2Url: String = "https://discord.gg/hTWqTmttD4"

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            clearPersistedActive(this)
            stopRpc(preserveError = false)
            stopSelf()
            return START_NOT_STICKY
        }

        if (intent?.action == ACTION_LOGOUT) {
            clearOAuthTokens(this)
            stopRpc(preserveError = false)
            stopSelf()
            return START_NOT_STICKY
        }

        if (intent == null) {
            // Redémarré par Android START_STICKY après arrêt en arrière-plan
            addDebugLog("Service redémarré par Android (START_STICKY)")
            if (!restorePersistedConfig()) {
                stopSelf()
                return START_NOT_STICKY
            }
            startForegroundNotification()
            acquireWakeLock()
            DiscordSocialBridge.serviceListener = this
            shouldRun = true
            connectOrRefresh()
            return START_STICKY
        }

        loadTokensFromPrefs()
        val nextAppId = intent.getStringExtra(EXTRA_APP_ID)?.trim()
            ?.takeIf { it.matches(Regex("^\\d{17,21}$")) }
            ?: applicationId.ifBlank { DiscordSocialBridge.DEFAULT_APPLICATION_ID }
        val nextName = intent.getStringExtra(EXTRA_NAME)?.trim()?.takeIf { it.isNotEmpty() } ?: activityName
        val nextDetails = intent.getStringExtra(EXTRA_DETAILS)?.trim()?.takeIf { it.isNotEmpty() } ?: details
        val nextState = intent.getStringExtra(EXTRA_STATE)?.trim()?.takeIf { it.isNotEmpty() } ?: stateText
        val nextLargeImg = intent.getStringExtra(EXTRA_LARGE_IMAGE)?.trim() ?: largeImage
        val nextLargeTxt = intent.getStringExtra(EXTRA_LARGE_TEXT)?.trim() ?: largeText
        val nextSmallImg = intent.getStringExtra(EXTRA_SMALL_IMAGE)?.trim() ?: smallImage
        val nextSmallTxt = intent.getStringExtra(EXTRA_SMALL_TEXT)?.trim() ?: smallText
        val nextBtn1Lbl = intent.getStringExtra(EXTRA_BTN1_LABEL)?.trim() ?: btn1Label
        val nextBtn1Url = intent.getStringExtra(EXTRA_BTN1_URL)?.trim() ?: btn1Url
        val nextBtn2Lbl = intent.getStringExtra(EXTRA_BTN2_LABEL)?.trim() ?: btn2Label
        val nextBtn2Url = intent.getStringExtra(EXTRA_BTN2_URL)?.trim() ?: btn2Url

        val appIdChanged = nextAppId != applicationId
        applicationId = nextAppId
        activityName = nextName
        details = nextDetails
        stateText = nextState
        largeImage = nextLargeImg
        largeText = nextLargeTxt
        smallImage = nextSmallImg
        smallText = nextSmallTxt
        btn1Label = nextBtn1Lbl
        btn1Url = nextBtn1Url
        btn2Label = nextBtn2Lbl
        btn2Url = nextBtn2Url

        if (accessToken.isBlank() && refreshToken.isBlank()) {
            updateStatus(
                running = false,
                connected = false,
                hasSession = false,
                username = null,
                error = "Autorisation Discord requise",
            )
            stopSelf()
            return START_NOT_STICKY
        }

        persistConfig()
        startForegroundNotification()
        acquireWakeLock()
        DiscordSocialBridge.serviceListener = this

        if (intent.action == ACTION_UPDATE_PRESENCE && shouldRun && !appIdChanged) {
            if (readyReceived) {
                sendPresenceUpdate()
            } else {
                mainHandler.post { startForegroundNotification() }
            }
            return START_STICKY
        }

        val wasRunning = shouldRun
        shouldRun = true
        if (!wasRunning || appIdChanged) {
            sessionStartMs = System.currentTimeMillis()
            connectOrRefresh()
        } else if (readyReceived) {
            sendPresenceUpdate()
        } else if (retryTask != null && !refreshing) {
            connectOrRefresh()
        }

        return START_STICKY
    }

    override fun onDestroy() {
        stopRpc(preserveError = true)
        releaseWakeLock()
        scheduler.shutdownNow()
        super.onDestroy()
    }

    private fun appIdLong(): Long =
        applicationId.toLongOrNull() ?: DiscordSocialBridge.DEFAULT_APPLICATION_ID.toLong()

    private fun loadTokensFromPrefs() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedAppId = prefs.getString("app_id", DiscordSocialBridge.DEFAULT_APPLICATION_ID)
            ?: DiscordSocialBridge.DEFAULT_APPLICATION_ID
        if (savedAppId.matches(Regex("^\\d{17,21}$"))) {
            applicationId = savedAppId
        }
        accessToken = prefs.getString("access_token", "") ?: ""
        refreshToken = prefs.getString("refresh_token", "") ?: ""
        expiresAtMs = prefs.getLong("expires_at_ms", 0L)
        val savedUser = prefs.getString("username", null)
        if (!savedUser.isNullOrBlank() && lastUsername.isNullOrBlank()) {
            updateStatus(
                running = isRunning,
                connected = isConnected,
                hasSession = accessToken.isNotBlank() || refreshToken.isNotBlank(),
                username = savedUser,
                error = lastError,
            )
        }
    }

    private fun persistConfig() {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putBoolean("active", true)
            .putString("app_id", applicationId)
            .putString("name", activityName)
            .putString("details", details)
            .putString("state", stateText)
            .putString("large_image", largeImage)
            .putString("large_text", largeText)
            .putString("small_image", smallImage)
            .putString("small_text", smallText)
            .putString("btn1_label", btn1Label)
            .putString("btn1_url", btn1Url)
            .putString("btn2_label", btn2Label)
            .putString("btn2_url", btn2Url)
            .apply()
    }

    private fun restorePersistedConfig(): Boolean {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.getBoolean("active", false)) return false
        loadTokensFromPrefs()
        if (accessToken.isBlank() && refreshToken.isBlank()) return false
        activityName = prefs.getString("name", "Park Rater") ?: "Park Rater"
        details = prefs.getString("details", "Joue au TCG · On vous conseille aussi !")
            ?: "Joue au TCG · On vous conseille aussi !"
        stateText = prefs.getString("state", "Gère son parc TCG") ?: "Gère son parc TCG"
        largeImage = prefs.getString("large_image", "tcg") ?: "tcg"
        largeText = prefs.getString("large_text", "Park Rater TCG") ?: "Park Rater TCG"
        smallImage = prefs.getString("small_image", "logo") ?: "logo"
        smallText = prefs.getString("small_text", "Park Rater") ?: "Park Rater"
        btn1Label = prefs.getString("btn1_label", "Le rejoindre") ?: "Le rejoindre"
        btn1Url = prefs.getString("btn1_url", "https://www.park-rater.com/tcg")
            ?: "https://www.park-rater.com/tcg"
        btn2Label = prefs.getString("btn2_label", "Tu connais pas ? Rejoins-nous !")
            ?: "Tu connais pas ? Rejoins-nous !"
        btn2Url = prefs.getString("btn2_url", "https://www.park-rater.com")
            ?: "https://www.park-rater.com"
        return true
    }

    private fun connectOrRefresh() {
        cancelRetry()
        readyReceived = false
        loadTokensFromPrefs()

        if (accessToken.isBlank() && refreshToken.isBlank()) {
            shouldRun = false
            updateStatus(
                running = false,
                connected = false,
                hasSession = false,
                username = null,
                error = "Autorisation Discord requise",
            )
            stopSelf()
            return
        }

        val needsRefresh = accessToken.isBlank() ||
            (expiresAtMs > 0L && System.currentTimeMillis() >= expiresAtMs - 3600_000L && refreshToken.isNotBlank())

        val remMin = if (expiresAtMs > 0L) ((expiresAtMs - System.currentTimeMillis()) / 60000L) else -1L
        addDebugLog("connectOrRefresh: appId=$applicationId needsRefresh=$needsRefresh expIn=${remMin}m")

        updateStatus(
            running = true,
            connected = false,
            hasSession = true,
            username = lastUsername,
            error = null,
        )

        if (needsRefresh && refreshToken.isNotBlank()) {
            triggerRefresh()
        } else {
            DiscordSocialBridge.connectWithToken(appIdLong(), accessToken)
        }
    }

    private fun triggerRefresh() {
        if (refreshing) return
        if (refreshToken.isBlank()) {
            handleAuthRevoked("Session Discord expirée — reconnecte-toi")
            return
        }
        addDebugLog("Refresh token OAuth2 en cours...")
        refreshing = true
        DiscordSocialBridge.refreshToken(appIdLong(), refreshToken)
    }

    private fun sendPresenceUpdate() {
        if (!shouldRun || !readyReceived) return
        lastPresenceHadImages = largeImage.isNotBlank() || smallImage.isNotBlank()
        addDebugLog("Envoi présence: [$largeImage/$smallImage] $details | $stateText | btn1=$btn1Label ($btn1Url) | btn2=$btn2Label")
        DiscordSocialBridge.updatePresence(
            appIdLong(),
            activityName,
            details,
            stateText,
            largeImage,
            largeText,
            smallImage,
            smallText,
            btn1Label,
            btn1Url,
            btn2Label,
            btn2Url,
            sessionStartMs,
        )
        mainHandler.post { startForegroundNotification() }
    }

    private fun handleAuthRevoked(message: String) {
        shouldRun = false
        readyReceived = false
        refreshing = false
        cancelRetry()
        clearOAuthTokens(this)
        DiscordSocialBridge.clearAndDisconnect()
        updateStatus(
            running = false,
            connected = false,
            hasSession = false,
            username = null,
            error = message,
        )
        stopSelf()
    }

    private fun scheduleRetry(delayMs: Long) {
        if (!shouldRun) return
        cancelRetry()
        retryTask = scheduler.schedule(
            {
                mainHandler.post {
                    if (shouldRun) connectOrRefresh()
                }
            },
            delayMs,
            TimeUnit.MILLISECONDS,
        )
    }

    private fun cancelRetry() {
        retryTask?.cancel(false)
        retryTask = null
    }

    private fun stopRpc(preserveError: Boolean) {
        shouldRun = false
        readyReceived = false
        refreshing = false
        cancelRetry()
        if (DiscordSocialBridge.serviceListener === this) {
            DiscordSocialBridge.serviceListener = null
        }
        DiscordSocialBridge.clearAndDisconnect()
        releaseWakeLock()
        sdkStateName = "Disconnected"
        if (!preserveError) {
            lastWarning = null
        }
        updateStatus(
            running = false,
            connected = false,
            hasSession = hasOAuthSession(this),
            username = if (hasOAuthSession(this)) lastUsername else null,
            error = if (preserveError) lastError else null,
        )
    }

    override fun onStatusChanged(status: Int, error: Int, errorDetail: Int, username: String) {
        if (!shouldRun) return
        val statusName = when (status) {
            DiscordSocialBridge.STATUS_DISCONNECTED -> "Disconnected"
            DiscordSocialBridge.STATUS_CONNECTING -> "Connecting"
            DiscordSocialBridge.STATUS_CONNECTED -> "Connected"
            DiscordSocialBridge.STATUS_READY -> "Ready"
            DiscordSocialBridge.STATUS_RECONNECTING -> "Reconnecting"
            DiscordSocialBridge.STATUS_DISCONNECTING -> "Disconnecting"
            DiscordSocialBridge.STATUS_HTTP_WAIT -> "HttpWait"
            else -> "Unknown($status)"
        }
        sdkStateName = statusName
        addDebugLog("Status -> $statusName (err=$error, detail=$errorDetail, user=$username)")

        when (status) {
            DiscordSocialBridge.STATUS_READY -> {
                readyReceived = true
                refreshing = false
                retryDelayMs = 3000L
                cancelRetry()
                val resolvedName = username.takeIf { it.isNotBlank() } ?: lastUsername
                if (!resolvedName.isNullOrBlank()) {
                    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                        .putString("username", resolvedName)
                        .apply()
                }
                updateStatus(
                    running = true,
                    connected = true,
                    hasSession = true,
                    username = resolvedName,
                    error = null,
                )
                sendPresenceUpdate()
            }
            DiscordSocialBridge.STATUS_CONNECTING,
            DiscordSocialBridge.STATUS_CONNECTED,
            DiscordSocialBridge.STATUS_HTTP_WAIT -> {
                readyReceived = false
                updateStatus(
                    running = true,
                    connected = false,
                    hasSession = true,
                    username = lastUsername,
                    error = null,
                )
            }
            DiscordSocialBridge.STATUS_RECONNECTING -> {
                readyReceived = false
                updateStatus(
                    running = true,
                    connected = false,
                    hasSession = true,
                    username = lastUsername,
                    error = if (error != 0) "Code $error ($errorDetail)" else null,
                )
            }
            DiscordSocialBridge.STATUS_DISCONNECTED -> {
                readyReceived = false
                if (error != 0 && refreshToken.isNotBlank() && !refreshing) {
                    updateStatus(
                        running = true,
                        connected = false,
                        hasSession = true,
                        username = lastUsername,
                        error = "Déconnecté (code $error / $errorDetail)",
                    )
                    scheduleRetry(retryDelayMs)
                    retryDelayMs = (retryDelayMs * 2).coerceAtMost(30000L)
                } else if (shouldRun) {
                    updateStatus(
                        running = true,
                        connected = false,
                        hasSession = true,
                        username = lastUsername,
                        error = if (error != 0) "Code $error ($errorDetail)" else null,
                    )
                    scheduleRetry(retryDelayMs)
                    retryDelayMs = (retryDelayMs * 2).coerceAtMost(30000L)
                }
            }
        }
    }

    override fun onRefreshTokenResult(
        ok: Boolean,
        accessToken: String,
        refreshToken: String,
        expiresIn: Int,
        error: String,
    ) {
        refreshing = false
        addDebugLog("RefreshToken -> ok=$ok expiresIn=${expiresIn}s err=$error")
        if (!shouldRun) return

        if (ok && accessToken.isNotBlank()) {
            val nextRefresh = refreshToken.ifBlank { this.refreshToken }
            saveOAuthTokens(this, applicationId, accessToken, nextRefresh, expiresIn)
            this.accessToken = accessToken
            this.refreshToken = nextRefresh
            this.expiresAtMs = if (expiresIn > 0) System.currentTimeMillis() + expiresIn * 1000L else 0L
            retryDelayMs = 3000L
            DiscordSocialBridge.connectWithToken(appIdLong(), accessToken)
            return
        }

        val lower = error.lowercase()
        val isRevoked = lower.contains("invalid_grant") ||
            lower.contains("revoked") ||
            lower.contains("401") ||
            lower.contains("403") ||
            lower.contains("unauthorized")
        if (isRevoked) {
            handleAuthRevoked("Autorisation Discord révoquée — reconnecte-toi")
            return
        }

        updateStatus(
            running = true,
            connected = false,
            hasSession = true,
            username = lastUsername,
            error = error.ifBlank { "Nouvelle tentative..." },
        )
        scheduleRetry(retryDelayMs)
        retryDelayMs = (retryDelayMs * 2).coerceAtMost(30000L)
    }

    override fun onConnectTokenResult(ok: Boolean, error: String) {
        addDebugLog("UpdateToken -> ok=$ok err=$error")
        if (!shouldRun || ok) return
        if (refreshToken.isNotBlank()) {
            triggerRefresh()
        } else {
            handleAuthRevoked(error.ifBlank { "Token OAuth2 invalide — reconnecte-toi" })
        }
    }

    override fun onTokenExpired() {
        addDebugLog("Callback TokenExpired reçu -> refresh")
        if (!shouldRun) return
        triggerRefresh()
    }

    override fun onPresenceResult(ok: Boolean, error: String) {
        if (!shouldRun) return
        if (ok) {
            addDebugLog("UpdateRichPresence -> OK")
            if (lastPresenceHadImages) {
                lastWarning = null
            }
            statusListener?.invoke()
            return
        }

        addDebugLog("UpdateRichPresence -> ERREUR: $error")
        val lower = error.lowercase()
        val isMissingAsset = lower.contains("unable to resolve") || lower.contains("asset")
        if (isMissingAsset && lastPresenceHadImages) {
            lastPresenceHadImages = false
            lastWarning = "Image '$largeImage' introuvable sur Discord — statut envoyé sans image"
            addDebugLog("Repli automatique sans image (assets manquants sur le portail)")
            DiscordSocialBridge.updatePresence(
                appIdLong(),
                activityName,
                details,
                stateText,
                "",
                "",
                "",
                "",
                btn1Label,
                btn1Url,
                btn2Label,
                btn2Url,
                sessionStartMs,
            )
            statusListener?.invoke()
            return
        }

        if (error.isNotBlank()) {
            lastWarning = error
            statusListener?.invoke()
        }
    }

    override fun onSdkLog(severity: Int, message: String) {
        val clean = message.trim().replace("\n", " ").take(180)
        if (clean.isBlank()) return
        // Garde Info/Warn/Error utiles sans noyer les logs
        if (severity >= 2 || clean.contains("error", ignoreCase = true) || clean.contains("fail", ignoreCase = true)) {
            val tag = when (severity) {
                4 -> "ERR"
                3 -> "WARN"
                else -> "SDK"
            }
            addDebugLog("[$tag] $clean")
        }
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ParkRater:DiscordRpcLock").apply {
                setReferenceCounted(false)
                acquire(12 * 60 * 60 * 1000L)
            }
        } catch (_: Throwable) {
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Throwable) {
        }
        wakeLock = null
    }

    private fun startForegroundNotification() {
        ensureChannel()
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val stopIntent = Intent(this, DiscordRpcService::class.java).apply {
            action = ACTION_STOP
        }
        val pFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val contentPending = PendingIntent.getActivity(this, 0, launchIntent, pFlags)
        val stopPending = PendingIntent.getService(this, 1, stopIntent, pFlags)

        val largeIcon = BitmapFactory.decodeResource(resources, R.drawable.notif_large_icon)
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notif_park_rater)
            .setLargeIcon(largeIcon)
            .setColor(0xFF540D1C.toInt())
            .setColorized(true)
            .setContentTitle("Discord Rich Presence actif")
            .setContentText("$activityName · $stateText")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setContentIntent(contentPending)
            .addAction(0, "Arrêter", stopPending)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (mgr.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "Discord Rich Presence",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "Maintient le statut Discord Rich Presence actif en arrière-plan"
                }
                mgr.createNotificationChannel(ch)
            }
        }
    }

    companion object {
        const val PREFS_NAME = "park_rater_discord_rpc"
        const val CHANNEL_ID = "park_rater_discord_rpc_channel"
        const val NOTIFICATION_ID = 7010
        const val ACTION_START = "com.parkrater.app.discord.START"
        const val ACTION_UPDATE_PRESENCE = "com.parkrater.app.discord.UPDATE"
        const val ACTION_STOP = "com.parkrater.app.discord.STOP"
        const val ACTION_LOGOUT = "com.parkrater.app.discord.LOGOUT"

        const val EXTRA_NAME = "name"
        const val EXTRA_DETAILS = "details"
        const val EXTRA_STATE = "state"
        const val EXTRA_APP_ID = "app_id"
        const val EXTRA_LARGE_IMAGE = "large_image"
        const val EXTRA_LARGE_TEXT = "large_text"
        const val EXTRA_SMALL_IMAGE = "small_image"
        const val EXTRA_SMALL_TEXT = "small_text"
        const val EXTRA_BTN1_LABEL = "btn1_label"
        const val EXTRA_BTN1_URL = "btn1_url"
        const val EXTRA_BTN2_LABEL = "btn2_label"
        const val EXTRA_BTN2_URL = "btn2_url"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var isConnected: Boolean = false
            private set

        @Volatile
        var hasSessionState: Boolean = false
            private set

        @Volatile
        var lastUsername: String? = null
            private set

        @Volatile
        var lastError: String? = null
            private set

        @Volatile
        var lastWarning: String? = null
            private set

        @Volatile
        var sdkStateName: String = "Disconnected"
            private set

        @Volatile
        var statusListener: (() -> Unit)? = null

        @Volatile
        var debugStreamingEnabled: Boolean = false

        private val debugLogBuffer = ArrayDeque<String>(64)
        private val logLock = Any()

        fun addDebugLog(msg: String) {
            val timeStr = try {
                SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
            } catch (_: Throwable) {
                "--:--:--"
            }
            val entry = "[$timeStr] $msg"
            synchronized(logLock) {
                if (debugLogBuffer.size >= 60) {
                    debugLogBuffer.removeFirst()
                }
                debugLogBuffer.addLast(entry)
            }
            if (debugStreamingEnabled) {
                statusListener?.invoke()
            }
        }

        fun getDebugLogs(): List<String> {
            synchronized(logLock) {
                return debugLogBuffer.toList()
            }
        }

        fun clearDebugLogs() {
            synchronized(logLock) {
                debugLogBuffer.clear()
            }
            statusListener?.invoke()
        }

        fun hasOAuthSession(ctx: Context): Boolean {
            val prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val access = prefs.getString("access_token", "") ?: ""
            val refresh = prefs.getString("refresh_token", "") ?: ""
            return access.isNotBlank() || refresh.isNotBlank()
        }

        fun getSavedUsername(ctx: Context): String? {
            return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString("username", null)
                ?.takeIf { it.isNotBlank() }
        }

        fun saveOAuthTokens(
            ctx: Context,
            appId: String,
            accessToken: String,
            refreshToken: String,
            expiresInSec: Int,
        ) {
            val expiresAt = if (expiresInSec > 0) {
                System.currentTimeMillis() + expiresInSec * 1000L
            } else {
                0L
            }
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putString("app_id", appId)
                .putString("access_token", accessToken)
                .putString("refresh_token", refreshToken)
                .putLong("expires_at_ms", expiresAt)
                .apply()
            hasSessionState = accessToken.isNotBlank() || refreshToken.isNotBlank()
            statusListener?.invoke()
        }

        fun clearPersistedActive(ctx: Context) {
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putBoolean("active", false)
                .apply()
        }

        fun clearOAuthTokens(ctx: Context) {
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putBoolean("active", false)
                .remove("access_token")
                .remove("refresh_token")
                .remove("expires_at_ms")
                .remove("username")
                .apply()
            hasSessionState = false
            lastUsername = null
            statusListener?.invoke()
        }

        private fun updateStatus(
            running: Boolean,
            connected: Boolean,
            hasSession: Boolean,
            username: String?,
            error: String?,
        ) {
            isRunning = running
            isConnected = connected
            hasSessionState = hasSession
            lastUsername = username
            lastError = error
            statusListener?.invoke()
        }
    }
}
