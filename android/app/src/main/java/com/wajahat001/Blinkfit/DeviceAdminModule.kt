package com.wajahat001.blinkfit

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.net.wifi.WifiManager
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * DeviceAdminModule
 *
 * Thin React Native bridge for the Android device-administrator APIs that the
 * parental controls and enforced-rest features need.
 *
 * Exposed methods:
 *  - isAdminActive      -> boolean
 *  - isDeviceOwner      -> boolean (true only for fully provisioned/MDM devices)
 *  - requestAdmin       -> opens the system "Activate device admin" screen
 *  - openAdminSettings  -> opens system Security settings to deactivate
 *  - lockDevice         -> DevicePolicyManager.lockNow()
 *  - setWifiEnabled     -> best effort; Android 10+ rejects this by design
 */
class DeviceAdminModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val devicePolicyManager: DevicePolicyManager? =
        reactContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager

    private val adminComponent = VisionGuardDeviceAdminReceiver.adminComponent(reactContext)

    override fun getName(): String = "DeviceAdmin"

    private fun isAdminActiveInternal(): Boolean =
        devicePolicyManager?.isAdminActive(adminComponent) == true

    @ReactMethod
    fun isAdminActive(promise: Promise) {
        try {
            promise.resolve(isAdminActiveInternal())
        } catch (e: Exception) {
            promise.reject("ADMIN_CHECK_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun isDeviceOwner(promise: Promise) {
        try {
            val isOwner = devicePolicyManager?.isDeviceOwnerApp(reactApplicationContext.packageName) == true
            promise.resolve(isOwner)
        } catch (e: Exception) {
            promise.reject("OWNER_CHECK_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun requestAdmin(promise: Promise) {
        try {
            val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent)
                putExtra(
                    DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "Vision Guard uses device administrator access only to enforce " +
                        "mandatory eye-rest breaks and guardian screen locks. It cannot " +
                        "erase data, change your password or disable the camera."
                )
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("ADMIN_REQUEST_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun openAdminSettings(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_SECURITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SETTINGS_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun lockDevice(promise: Promise) {
        val policy = devicePolicyManager
        if (policy == null || !isAdminActiveInternal()) {
            promise.reject(
                "ADMIN_INACTIVE",
                "Device administrator is not enabled on this device."
            )
            return
        }
        try {
            policy.lockNow()
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("LOCK_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun setWifiEnabled(enabled: Boolean, promise: Promise) {
        // Android 10 (API 29) removed app-level Wi-Fi toggling. Devices running
        // as device owner can apply network policy through an MDM/DPC instead.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            promise.reject(
                "NOT_SUPPORTED",
                "Android 10+ prevents normal apps from switching Wi-Fi on or off. " +
                    "Use device-owner (MDM) provisioning or the system Wi-Fi settings."
            )
            return
        }
        try {
            @Suppress("DEPRECATION")
            val wifiManager = reactApplicationContext.applicationContext
                .getSystemService(Context.WIFI_SERVICE) as WifiManager
            @Suppress("DEPRECATION")
            val updated = wifiManager.setWifiEnabled(enabled)
            promise.resolve(updated)
        } catch (e: Exception) {
            promise.reject("WIFI_TOGGLE_FAILED", e.message, e)
        }
    }
}
