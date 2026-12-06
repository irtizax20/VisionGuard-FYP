package com.wajahat001.blinkfit

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * AlarmManager safety net for the continuous-use schedule.
 *
 * The foreground service timer is the primary scheduler. If the process was
 * killed, a Doze window delayed the timer, or an OEM task cleaner removed the
 * service, this receiver wakes the service and lets it re-evaluate the
 * wall-clock schedule (including re-showing an active lock).
 *
 * Android 12+ restricts starting a foreground service from the background.
 * When that start is rejected we fall back to a high-priority (full-screen when
 * allowed) notification so the user cannot miss a guardian lock.
 */
class ScreenTimeAlarmReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "ScreenTimeAlarmReceiver"
        const val ACTION_CHECK = "com.wajahat001.blinkfit.SCHEDULED_CHECK"
        const val ACTION_RESTART = "com.wajahat001.blinkfit.SCHEDULED_RESTART"
        private const val CHANNEL_ID = "visionguard-scheduled-lock"
        private const val NOTIFICATION_ID = 1011
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
        if (!prefs.getBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, false)) {
            return
        }

        val serviceIntent = Intent(context, ScreenTimeService::class.java).apply {
            action = ScreenTimeService.ACTION_CHECK_NOW
        }
        val started = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent)
            } else {
                context.startService(serviceIntent)
            }
            Log.d(TAG, "Scheduled check woke ScreenTimeService (${intent?.action})")
            true
        } catch (e: Exception) {
            Log.w(TAG, "Could not start ScreenTimeService from alarm", e)
            false
        }

        if (!started) {
            postFallbackNotification(context, prefs)
        }
    }

    private fun postFallbackNotification(context: Context, prefs: android.content.SharedPreferences) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                return
            }

            val manager =
                context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_ID,
                        "VisionGuard locks",
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        description = "Guardian locks and enforced eye rests"
                        enableVibration(true)
                    }
                )
            }

            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra("visionguard_locked", true)
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                0,
                launchIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )

            val parentalLocked = prefs.getBoolean(ScreenTimeService.KEY_PARENTAL_LOCKED, false)
            val title = if (parentalLocked) {
                "Parent has locked this device"
            } else {
                "VisionGuard protection is active"
            }
            val body = if (parentalLocked) {
                "Open VisionGuard. Only a parent or guardian can unlock this device."
            } else {
                "Open VisionGuard to continue your eye-care schedule."
            }

            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setSmallIcon(R.mipmap.ic_launcher)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .setFullScreenIntent(pendingIntent, true)

            manager.notify(NOTIFICATION_ID, builder.build())
        } catch (e: Exception) {
            Log.w(TAG, "Could not post fallback notification", e)
        }
    }
}
