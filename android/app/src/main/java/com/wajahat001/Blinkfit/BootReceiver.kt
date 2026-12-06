package com.wajahat001.blinkfit

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/**
 * Restarts monitoring after a device reboot.
 *
 * The same `ScreenTimeTracker` preferences file is used by the service and the
 * React Native bridge, so the restart decision sees the real armed/tracking
 * state instead of a separate, never-written file.
 */
class BootReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "VisionGuardBootReceiver"
        private const val PREFS_NAME = "ScreenTimeTracker"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
            intent.action != "android.intent.action.QUICKBOOT_POWERON"
        ) {
            return
        }

        Log.d(TAG, "Device reboot completed. Checking whether monitoring should resume...")
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val armed = prefs.getBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, false)
        val wasActive = prefs.getBoolean("isServiceActive", false)

        // A signed-out device is never restarted into a lock. A signed-in user
        // whose tracking was active resumes screen-time monitoring.
        if (!armed && !wasActive) {
            Log.d(TAG, "Monitoring was not active before reboot. Not starting service.")
            return
        }

        try {
            val serviceIntent = Intent(context, ScreenTimeService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent)
            } else {
                context.startService(serviceIntent)
            }
            Log.d(TAG, "ScreenTimeService restarted after reboot.")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to restart ScreenTimeService on boot", e)
        }
    }
}
