package com.wajahat001.blinkfit

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/**
 * BootReceiver
 * 
 * Automatically recovers and restarts the VisionGuard ScreenTimeService upon
 * device reboot (RECEIVE_BOOT_COMPLETED).
 * 
 * Ensures continuous screen time tracking and break enforcement survive reboots.
 */
class BootReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "VisionGuardBootReceiver"
        private const val PREFS_NAME = "ScreenTimeTrackerPrefs"
        private const val KEY_TRACKING_ENABLED = "isTrackingEnabled"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || 
            intent.action == "android.intent.action.QUICKBOOT_POWERON") {
            
            Log.d(TAG, "Device reboot completed. Checking if ScreenTimeService should resume...")
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val shouldTrack = prefs.getBoolean(KEY_TRACKING_ENABLED, true)

            if (shouldTrack) {
                val serviceIntent = Intent(context, ScreenTimeService::class.java)
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        context.startForegroundService(serviceIntent)
                    } else {
                        context.startService(serviceIntent)
                    }
                    Log.d(TAG, "ScreenTimeService restarted successfully after reboot.")
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to restart ScreenTimeService on boot:", e)
                }
            } else {
                Log.d(TAG, "Tracking was disabled by user prior to reboot. Not starting service.")
            }
        }
    }
}
