package com.parkrater.app.notifications

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class BoosterNotificationModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "BoosterNotificationModule"

    private fun buildAlarmIntent(notificationId: Int, title: String, body: String): PendingIntent {
        val intent = Intent(reactContext, BoosterNotificationReceiver::class.java).apply {
            putExtra(BoosterNotificationReceiver.EXTRA_NOTIFICATION_ID, notificationId)
            putExtra(BoosterNotificationReceiver.EXTRA_TITLE, title)
            putExtra(BoosterNotificationReceiver.EXTRA_BODY, body)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getBroadcast(reactContext, notificationId, intent, flags)
    }

    @ReactMethod
    fun scheduleNotification(
        notificationId: Int,
        triggerAtMillis: Double,
        repeatIntervalHours: Int,
        title: String,
        body: String,
        promise: Promise,
    ) {
        try {
            BoosterNotificationReceiver.ensureChannel(reactContext)
            val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pendingIntent = buildAlarmIntent(notificationId, title, body)
            alarmManager.cancel(pendingIntent)

            val triggerAt = triggerAtMillis.toLong().coerceAtLeast(System.currentTimeMillis() + 1000L)
            if (repeatIntervalHours > 0) {
                val intervalMs = repeatIntervalHours.toLong() * 60L * 60L * 1000L
                alarmManager.setInexactRepeating(
                    AlarmManager.RTC_WAKEUP,
                    triggerAt,
                    intervalMs,
                    pendingIntent,
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
            } else {
                alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_SCHEDULE_BOOSTER", e.message, e)
        }
    }

    @ReactMethod
    fun cancelNotification(notificationId: Int, promise: Promise) {
        try {
            val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pendingIntent = buildAlarmIntent(
                notificationId,
                BoosterNotificationReceiver.DEFAULT_TITLE,
                BoosterNotificationReceiver.DEFAULT_BODY,
            )
            alarmManager.cancel(pendingIntent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_CANCEL_BOOSTER", e.message, e)
        }
    }

    @ReactMethod
    fun showNow(notificationId: Int, title: String, body: String, promise: Promise) {
        try {
            BoosterNotificationReceiver.showNotification(reactContext, notificationId, title, body)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_SHOW_BOOSTER", e.message, e)
        }
    }
}
