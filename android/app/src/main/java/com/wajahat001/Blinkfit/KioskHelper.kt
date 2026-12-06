package com.wajahat001.blinkfit

import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.util.Log

/**
 * Optional kiosk hardening.
 *
 * A normal Device Admin cannot block Home/Recents. If the phone was provisioned
 * as a device owner (the supported way to ship a locked-down eye-care device),
 * we can additionally pin VisionGuard into Lock Task mode while a guardian lock
 * or an enforced rest is active. On all other phones the focusable overlay plus
 * foreground service restart remains the supported best effort.
 */
object KioskHelper {
    private const val TAG = "KioskHelper"

    fun applyState(activity: MainActivity) {
        activity.runOnUiThread {
            try {
                applyStateInternal(activity)
            } catch (e: Exception) {
                Log.w(TAG, "Could not update Lock Task state", e)
            }
        }
    }

    private fun applyStateInternal(activity: MainActivity) {
        val dpm = activity.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        if (!dpm.isDeviceOwnerApp(activity.packageName)) return

        val prefs = activity.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
        val armed = prefs.getBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, false)
        val parentalLocked = prefs.getBoolean(ScreenTimeService.KEY_PARENTAL_LOCKED, false)
        val restUntil = prefs.getLong(ScreenTimeService.KEY_REST_LOCK_UNTIL, 0)
        val shouldLock = armed && (parentalLocked || restUntil > System.currentTimeMillis())

        val activityManager = activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val inLockTask = activityManager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE

        if (shouldLock) {
            val admin = VisionGuardDeviceAdminReceiver.adminComponent(activity)
            dpm.setLockTaskPackages(admin, arrayOf(activity.packageName))
            if (!inLockTask) {
                activity.startLockTask()
                Log.d(TAG, "Entered Lock Task mode for active lock")
            }
        } else if (inLockTask) {
            activity.stopLockTask()
            Log.d(TAG, "Exited Lock Task mode")
        }
    }
}
