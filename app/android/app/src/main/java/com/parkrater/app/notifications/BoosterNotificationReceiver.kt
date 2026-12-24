package com.parkrater.app.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Build
import androidx.core.app.NotificationCompat
import com.parkrater.app.MainActivity
import com.parkrater.app.R

class BoosterNotificationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, DEFAULT_NOTIFICATION_ID)
        val title = intent.getStringExtra(EXTRA_TITLE) ?: DEFAULT_TITLE
        val body = intent.getStringExtra(EXTRA_BODY) ?: DEFAULT_BODY
        showNotification(context, notificationId, title, body)
    }

    companion object {
        const val CHANNEL_ID = "park_rater_booster_channel"
        const val DEFAULT_NOTIFICATION_ID = 7001
        const val EXTRA_NOTIFICATION_ID = "extra_notification_id"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_BODY = "extra_body"
        const val DEFAULT_TITLE = "Booster prêt !"
        const val DEFAULT_BODY = "Ton booster de cartes Park Rater est disponible à l'ouverture."
        const val PARK_RATER_RED = 0xFFA3162B.toInt()

        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                if (manager.getNotificationChannel(CHANNEL_ID) == null) {
                    val channel = NotificationChannel(
                        CHANNEL_ID,
                        "Notifications Park Rater",
                        NotificationManager.IMPORTANCE_HIGH,
                    ).apply {
                        description = "Rappels automatiques et manuels pour la récolte et les boosters"
                        enableLights(true)
                        lightColor = PARK_RATER_RED
                    }
                    manager.createNotificationChannel(channel)
                }
            }
        }

        fun showNotification(
            context: Context,
            notificationId: Int,
            title: String,
            body: String,
        ) {
            ensureChannel(context)
            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
            val contentIntent = PendingIntent.getActivity(context, notificationId, launchIntent, pendingFlags)
            val largeIcon = BitmapFactory.decodeResource(context.resources, R.drawable.notif_large_icon)

            val notification = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notif_park_rater)
                .setLargeIcon(largeIcon)
                .setColor(PARK_RATER_RED)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(contentIntent)
                .build()

            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(notificationId, notification)
        }
    }
}
