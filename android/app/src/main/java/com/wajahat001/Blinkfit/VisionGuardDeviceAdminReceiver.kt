package com.wajahat001.blinkfit

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * VisionGuardDeviceAdminReceiver
 *
 * Receives device-administrator lifecycle callbacks. The only privileged
 * action Vision Guard uses is force-lock (DevicePolicyManager.lockNow()), which
 * lets a guardian lock or a mandatory rest break lock the phone screen.
 *
 * Full kiosk / "cannot unlock" behaviour still requires device-owner
 * provisioning (see docs/RUN_AND_DEVICE_ADMIN.md).
 */
class VisionGuardDeviceAdminReceiver : DeviceAdminReceiver() {

    companion object {
        private const val TAG = "VisionGuardDeviceAdmin"

        /** Component name used by DevicePolicyManager to identify this admin. */
        fun adminComponent(context: Context): ComponentName =
            ComponentName(context.applicationContext, VisionGuardDeviceAdminReceiver::class.java)
    }

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        Log.d(TAG, "Device administrator enabled for ${context.packageName}")
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
        Log.d(TAG, "Device administrator disabled for ${context.packageName}")
    }
}
