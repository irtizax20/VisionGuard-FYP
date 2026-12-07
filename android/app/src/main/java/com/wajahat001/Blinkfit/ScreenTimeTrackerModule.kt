package com.wajahat001.blinkfit

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import com.facebook.react.bridge.*
import java.text.SimpleDateFormat
import java.util.*

class ScreenTimeTrackerModule(reactContext: ReactApplicationContext) : 
    ReactContextBaseJavaModule(reactContext) {

    private val screenReceiver = ScreenStateReceiver()
    private var isReceiverRegistered = false

    override fun getName(): String {
        return "ScreenTimeTracker"
    }

    @ReactMethod
    fun startTracking(promise: Promise) {
        try {
            val context = reactApplicationContext
            val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            
            // Always register screen state receiver if not already registered
            if (!isReceiverRegistered) {
                val filter = IntentFilter().apply {
                    addAction(Intent.ACTION_SCREEN_ON)
                    addAction(Intent.ACTION_SCREEN_OFF)
                    addAction(Intent.ACTION_USER_PRESENT) // resume after unlock
                }
                context.registerReceiver(screenReceiver, filter)
                isReceiverRegistered = true
                Log.d("ScreenTimeTracker", "Screen state receiver registered")
            }
            
            // Check if already tracking and service is running
            val isAlreadyActive = prefs.getBoolean("isServiceActive", false)
            Log.d("ScreenTimeTracker", "startTracking() called - isServiceActive: $isAlreadyActive")
            
            if (isAlreadyActive) {
                // Already tracking - ensure service is running and update screen state
                val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
                val isScreenActuallyOn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                    powerManager.isInteractive
                } else {
                    @Suppress("DEPRECATION")
                    powerManager.isScreenOn
                }
                
                // Update screen state if it's ON but not tracked
                val currentScreenOn = prefs.getBoolean("isScreenOn", false)
                val lastScreenOnTime = prefs.getLong("lastScreenOnTime", 0)
                Log.d("ScreenTimeTracker", "Screen state check - PowerManager says: $isScreenActuallyOn, SharedPrefs says: $currentScreenOn, lastScreenOnTime: $lastScreenOnTime")
                
                if (isScreenActuallyOn && (!currentScreenOn || lastScreenOnTime == 0L)) {
                    val now = System.currentTimeMillis()
                    prefs.edit().apply {
                        putLong("lastScreenOnTime", now)
                        putBoolean("isScreenOn", true)
                        apply()
                    }
                    Log.d("ScreenTimeTracker", "✅ FIXED: Updated screen state to ON at $now - resuming tracking")
                } else if (isScreenActuallyOn && currentScreenOn) {
                    Log.d("ScreenTimeTracker", "✓ Screen already tracked as ON - no update needed")
                } else if (!isScreenActuallyOn) {
                    Log.d("ScreenTimeTracker", "⚠️ Screen is actually OFF - tracking will resume when screen turns ON")
                }
                
                val serviceIntent = Intent(context, ScreenTimeService::class.java)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(serviceIntent)
                } else {
                    context.startService(serviceIntent)
                }
                Log.d("ScreenTimeTracker", "Tracking already active - service ensured, data preserved")
                promise.resolve(true)
                return
            }

            // First time starting - initialize tracking state
            val now = System.currentTimeMillis()
            val today = getTodayDateString()
            
            // Check if screen is actually ON right now using PowerManager
            val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            val isScreenActuallyOn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                powerManager.isInteractive
            } else {
                @Suppress("DEPRECATION")
                powerManager.isScreenOn
            }
            
            prefs.edit().apply {
                putLong("lastScreenOnTime", if (isScreenActuallyOn) now else 0)
                putBoolean("isScreenOn", isScreenActuallyOn)
                putBoolean("isServiceActive", true) // Mark tracking as active
                putString("lastSavedDate", today) // Set date on tracking start
                putLong(ScreenTimeService.KEY_CONTINUOUS_LAST_TICK, now)
                apply()
            }
            Log.d("ScreenTimeTracker", "First time tracking start - screen is ${if (isScreenActuallyOn) "ON" else "OFF"}, lastScreenOnTime: ${if (isScreenActuallyOn) now else 0}, initialized state")

            // Start foreground service
            val serviceIntent = Intent(context, ScreenTimeService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent)
            } else {
                context.startService(serviceIntent)
            }

            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("START_ERROR", "Failed to start tracking: ${e.message}")
        }
    }

    @ReactMethod
    fun stopTracking(promise: Promise) {
        try {
            val context = reactApplicationContext
            val now = System.currentTimeMillis()
            
            // Mark tracking as inactive and disarm the enforced rest so a
            // signed-out device can never be locked by leftover usage.
            val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            prefs.edit().apply {
                putBoolean("isServiceActive", false)
                putBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, false)
                putLong(ScreenTimeService.KEY_CONTINUOUS_ACCUMULATED, 0)
                putLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
                putInt(ScreenTimeService.KEY_DISTANCE_REMINDER_BUCKET, 0)
                putInt(ScreenTimeService.KEY_BREAK_REMINDER_BUCKET, 0)
                remove(ScreenTimeService.KEY_REST_LOCK_UNTIL)
                putBoolean(ScreenTimeService.KEY_PARENTAL_LOCKED, false)
                remove(ScreenTimeService.KEY_PARENTAL_LOCK_REASON)
                remove(ScreenTimeService.KEY_PARENTAL_LOCK_SOURCE)
                putBoolean(ScreenTimeService.KEY_PARENTAL_LIMIT_ENABLED, false)
                remove(ScreenTimeService.KEY_PARENTAL_UNLOCK_DATE)
                putBoolean(ScreenTimeService.KEY_NETWORK_PAUSED, false)
                remove(ScreenTimeService.KEY_SYNC_UID)
                remove(ScreenTimeService.KEY_SYNC_API_KEY)
                remove(ScreenTimeService.KEY_SYNC_REFRESH_TOKEN)
                remove(ScreenTimeService.KEY_SYNC_ID_TOKEN)
                remove(ScreenTimeService.KEY_SYNC_ID_TOKEN_SAVED_AT)
                apply()
            }
            
            // Unregister receiver
            if (isReceiverRegistered) {
                try {
                    context.unregisterReceiver(screenReceiver)
                    isReceiverRegistered = false
                } catch (e: Exception) {
                    // Already unregistered
                }
            }

            // Ask the running service to remove any visible rest overlay before
            // it is stopped; stopService alone does not remove WindowManager views.
            try {
                // Logging out must clear a guardian lock as well as a rest.
                startServiceAction(
                    context,
                    ScreenTimeService.ACTION_CLEAR_PARENTAL_LOCK,
                    allowToday = false
                )
                val endRestIntent = Intent(context, ScreenTimeService::class.java).apply {
                    action = ScreenTimeService.ACTION_END_REST
                }
                context.startService(endRestIntent)
            } catch (e: Exception) {
                Log.e("ScreenTimeTracker", "Failed to end active rest", e)
            }

            // Stop service
            val serviceIntent = Intent(context, ScreenTimeService::class.java)
            context.stopService(serviceIntent)

            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("STOP_ERROR", "Failed to stop tracking: ${e.message}")
        }
    }

    /**
     * Arm/disarm the native 2-hour continuous-use lock. Called by the RN
     * EnforcedBreakService only after a user signs in, so the boot-started
     * service can never show a rest screen over the login page.
     */
    @ReactMethod
    fun setEnforcedBreakArmed(enabled: Boolean, promise: Promise) {
        try {
            val context = reactApplicationContext
            val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val wasArmed = prefs.getBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, false)

            prefs.edit().apply {
                putBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, enabled)
                // Begin a fresh window only when transitioning from signed-out
                // to signed-in. Re-arming for the same user (for example on a
                // token refresh) must not wipe an in-progress 2-hour clock.
                if (enabled != wasArmed) {
                    putLong(ScreenTimeService.KEY_CONTINUOUS_ACCUMULATED, 0)
                    putLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
                    putInt(ScreenTimeService.KEY_DISTANCE_REMINDER_BUCKET, 0)
                    putInt(ScreenTimeService.KEY_BREAK_REMINDER_BUCKET, 0)
                }
                if (!enabled) {
                    remove(ScreenTimeService.KEY_REST_LOCK_UNTIL)
                    remove(ScreenTimeService.KEY_SYNC_UID)
                    remove(ScreenTimeService.KEY_SYNC_API_KEY)
                    remove(ScreenTimeService.KEY_SYNC_REFRESH_TOKEN)
                    remove(ScreenTimeService.KEY_SYNC_ID_TOKEN)
                    remove(ScreenTimeService.KEY_SYNC_ID_TOKEN_SAVED_AT)
                }
                apply()
            }

            if (enabled) {
                // Ensure the foreground ScreenTimeService is running as soon as a
                // user signs in, even before optional Usage Access is granted.
                val serviceIntent = Intent(context, ScreenTimeService::class.java).apply {
                    action = ScreenTimeService.ACTION_CHECK_NOW
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(serviceIntent)
                } else {
                    context.startService(serviceIntent)
                }
            } else if (prefs.getBoolean("isServiceActive", false)) {
                val endRestIntent = Intent(context, ScreenTimeService::class.java).apply {
                    action = ScreenTimeService.ACTION_END_REST
                }
                context.startService(endRestIntent)
            }

            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("ARM_ERROR", "Failed to update enforced break state: ${e.message}")
        }
    }

    /** Continuous screen-on seconds used by the native 2-hour lock. */
    @ReactMethod
    fun getContinuousUseSeconds(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            promise.resolve(
                ContinuousUseClock.elapsedSeconds(prefs, System.currentTimeMillis()).toInt()
            )
        } catch (e: Exception) {
            promise.resolve(0)
        }
    }

    /**
     * Switch the native enforced-break clock between the real 2 hour / 5 minute
     * timings and the 2 minute / 30 second presentation demo. The clock is reset
     * on every change so a demo can be shown immediately without inheriting the
     * previous session's accumulated time.
     */
    @ReactMethod
    fun setEnforcedBreakDemoMode(enabled: Boolean, promise: Promise) {
        try {
            val context = reactApplicationContext
            val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val wasDemo = prefs.getBoolean(ScreenTimeService.KEY_DEMO_MODE, false)

            prefs.edit().apply {
                putBoolean(ScreenTimeService.KEY_DEMO_MODE, enabled)
                if (enabled != wasDemo) {
                    putLong(ScreenTimeService.KEY_CONTINUOUS_ACCUMULATED, 0)
                    putLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
                    putInt(ScreenTimeService.KEY_DISTANCE_REMINDER_BUCKET, 0)
                    putInt(ScreenTimeService.KEY_BREAK_REMINDER_BUCKET, 0)
                }
                apply()
            }

            if (prefs.getBoolean("isServiceActive", false) ||
                prefs.getBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, false)
            ) {
                val intent = Intent(context, ScreenTimeService::class.java).apply {
                    action = ScreenTimeService.ACTION_UPDATE_INTERVAL
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("DEMO_MODE_ERROR", "Failed to set demo mode: ${e.message}")
        }
    }

    @ReactMethod
    fun getEnforcedBreakDemoMode(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            promise.resolve(prefs.getBoolean(ScreenTimeService.KEY_DEMO_MODE, false))
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    /**
     * Mirror the guardian's daily limit into native preferences. The native
     * service checks it every minute and shows a lock that only the guardian
     * can clear.
     */
    @ReactMethod
    fun setParentalLimit(enabled: Boolean, hours: Double, promise: Promise) {
        try {
            val context = reactApplicationContext
            val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            val prevEnabled = prefs.getBoolean(ScreenTimeService.KEY_PARENTAL_LIMIT_ENABLED, false)
            val prevHours = prefs.getFloat(ScreenTimeService.KEY_PARENTAL_LIMIT_HOURS, 8f)
            val changed = prevEnabled != enabled || kotlin.math.abs(prevHours - hours.toFloat()) > 0.01f

            val editor = prefs.edit()
                .putBoolean(ScreenTimeService.KEY_PARENTAL_LIMIT_ENABLED, enabled)
                .putFloat(ScreenTimeService.KEY_PARENTAL_LIMIT_HOURS, hours.toFloat())
            if (changed) {
                editor.remove(ScreenTimeService.KEY_PARENTAL_UNLOCK_DATE)
            }
            editor.apply()

            val lockSource = prefs.getString(ScreenTimeService.KEY_PARENTAL_LOCK_SOURCE, "")
            val clearLimitLock = lockSource == "limit" && (!enabled || changed)
            if (clearLimitLock) {
                // Disabling or changing the limit lifts a limit-driven lock so
                // the new value is evaluated cleanly. A manual guardian lock
                // (lockSource == "guardian") is never cleared by a limit change.
                startServiceAction(context, ScreenTimeService.ACTION_CLEAR_PARENTAL_LOCK, allowToday = false)
            } else {
                startServiceAction(context, ScreenTimeService.ACTION_REFRESH_PARENTAL, allowToday = false)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("PARENTAL_LIMIT_ERROR", "Failed to set parental limit: ${e.message}")
        }
    }

    /**
     * Apply or clear a guardian lock. `allowToday` records a one-day override so
     * an exceeded daily limit does not immediately re-lock after a manual unlock.
     */
    @ReactMethod
    fun setParentalLock(locked: Boolean, allowToday: Boolean, promise: Promise) {
        try {
            val context = reactApplicationContext
            val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)

            if (locked) {
                prefs.edit()
                    .putBoolean(ScreenTimeService.KEY_PARENTAL_LOCKED, true)
                    .putString(
                        ScreenTimeService.KEY_PARENTAL_LOCK_REASON,
                        "A parent or guardian has locked this device."
                    )
                    .putString(ScreenTimeService.KEY_PARENTAL_LOCK_SOURCE, "guardian")
                    .apply()
                startServiceAction(context, ScreenTimeService.ACTION_REFRESH_PARENTAL, allowToday = false)
            } else {
                startServiceAction(context, ScreenTimeService.ACTION_CLEAR_PARENTAL_LOCK, allowToday)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("PARENTAL_LOCK_ERROR", "Failed to set parental lock: ${e.message}")
        }
    }

    /** Current guardian-limit/lock state for the React Native layer. */
    @ReactMethod
    fun getParentalStatus(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            val status = Arguments.createMap().apply {
                putBoolean(
                    "limitEnabled",
                    prefs.getBoolean(ScreenTimeService.KEY_PARENTAL_LIMIT_ENABLED, false)
                )
                putDouble(
                    "limitHours",
                    prefs.getFloat(ScreenTimeService.KEY_PARENTAL_LIMIT_HOURS, 8f).toDouble()
                )
                putBoolean(
                    "locked",
                    prefs.getBoolean(ScreenTimeService.KEY_PARENTAL_LOCKED, false)
                )
                putString(
                    "lockSource",
                    prefs.getString(ScreenTimeService.KEY_PARENTAL_LOCK_SOURCE, "")
                )
            }
            promise.resolve(status)
        } catch (e: Exception) {
            promise.reject("PARENTAL_STATUS_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun triggerEnforcedRest(durationSeconds: Int, promise: Promise) {
        try {
            val context = reactApplicationContext
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
                promise.resolve(false)
                return
            }
            val intent = Intent(context, ScreenTimeService::class.java).apply {
                action = ScreenTimeService.ACTION_TRIGGER_REST
                putExtra(ScreenTimeService.EXTRA_DURATION_SECONDS, durationSeconds)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w("ScreenTimeTracker", "Failed to trigger native enforced rest", e)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun setNetworkPaused(paused: Boolean, promise: Promise) {
        try {
            val context = reactApplicationContext
            val intent = Intent(context, ScreenTimeService::class.java).apply {
                action = ScreenTimeService.ACTION_SET_NETWORK_PAUSED
                putExtra(ScreenTimeService.EXTRA_NETWORK_PAUSED, paused)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun setSyncCredentials(
        uid: String?,
        apiKey: String?,
        refreshToken: String?,
        idToken: String?,
        promise: Promise,
    ) {
        try {
            val context = reactApplicationContext
            val prefs = context.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            val editor = prefs.edit()
            if (uid.isNullOrBlank()) {
                editor
                    .remove(ScreenTimeService.KEY_SYNC_UID)
                    .remove(ScreenTimeService.KEY_SYNC_API_KEY)
                    .remove(ScreenTimeService.KEY_SYNC_REFRESH_TOKEN)
                    .remove(ScreenTimeService.KEY_SYNC_ID_TOKEN)
                    .remove(ScreenTimeService.KEY_SYNC_ID_TOKEN_SAVED_AT)
            } else {
                editor.putString(ScreenTimeService.KEY_SYNC_UID, uid)
                if (!apiKey.isNullOrBlank()) {
                    editor.putString(ScreenTimeService.KEY_SYNC_API_KEY, apiKey)
                }
                if (!refreshToken.isNullOrBlank()) {
                    editor.putString(ScreenTimeService.KEY_SYNC_REFRESH_TOKEN, refreshToken)
                }
                if (!idToken.isNullOrBlank()) {
                    editor
                        .putString(ScreenTimeService.KEY_SYNC_ID_TOKEN, idToken)
                        .putLong(ScreenTimeService.KEY_SYNC_ID_TOKEN_SAVED_AT, System.currentTimeMillis())
                }
            }
            editor.apply()

            if (!uid.isNullOrBlank() &&
                prefs.getBoolean(ScreenTimeService.KEY_ENFORCED_BREAK_ARMED, false)
            ) {
                startServiceAction(context, ScreenTimeService.ACTION_REFRESH_PARENTAL, allowToday = false)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    private fun startServiceAction(context: Context, action: String, allowToday: Boolean) {
        try {
            val intent = Intent(context, ScreenTimeService::class.java).apply {
                this.action = action
                putExtra(ScreenTimeService.EXTRA_ALLOW_TODAY, allowToday)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        } catch (e: Exception) {
            Log.e("ScreenTimeTracker", "Failed to send $action to ScreenTimeService", e)
        }
    }

    @ReactMethod
    fun getTodayScreenTime(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)

            // Check if date has changed (midnight passed)
            val today = getTodayDateString()
            val lastSavedDate = prefs.getString("lastSavedDate", "")
            
            if (lastSavedDate != today) {
                // Check if we have data from Firestore (setTodayScreenTime was called)
                val totalSecondsToday = prefs.getLong("totalSecondsToday", 0)
                
                if (totalSecondsToday > 0) {
                    // Data exists from Firestore - just update date, DON'T reset
                    Log.d("ScreenTimeTracker", "Date changed but have Firestore data (${totalSecondsToday}s) - updating date only")
                    prefs.edit().putString("lastSavedDate", today).apply()
                    promise.resolve(totalSecondsToday.toInt())
                    return
                }
                
                // No data from Firestore - reset for new day
                Log.d("ScreenTimeTracker", "Date changed and no data - resetting to 0")
                prefs.edit().apply {
                    putLong("totalSecondsToday", 0)
                    putLong("pendingSeconds", 0)
                    putLong("lastScreenOnTime", 0)
                    putBoolean("isScreenOn", false)
                    putString("lastSavedDate", today)
                    apply()
                }
                promise.resolve(0)
                return
            }

            val totalSecondsToday = prefs.getLong("totalSecondsToday", 0)
            val pendingSeconds = prefs.getLong("pendingSeconds", 0)
            val isScreenOn = prefs.getBoolean("isScreenOn", false)
            val lastScreenOnTime = prefs.getLong("lastScreenOnTime", 0)

            Log.d("ScreenTimeTracker", "getTodayScreenTime - total: ${totalSecondsToday}s, pending: ${pendingSeconds}s, isScreenOn: $isScreenOn, lastScreenOnTime: $lastScreenOnTime")

            // Base seconds from persisted + pending
            var totalSeconds = totalSecondsToday + pendingSeconds

            // If screen is currently ON, add live session seconds from lastScreenOnTime until now
            if (isScreenOn && lastScreenOnTime != 0L) {
                val now = System.currentTimeMillis()
                val sessionDurationMillis = now - lastScreenOnTime
                // Round down to full seconds for consistent display
                val sessionSeconds = sessionDurationMillis / 1000
                if (sessionSeconds > 0) {
                    totalSeconds += sessionSeconds
                    Log.d("ScreenTimeTracker", "Adding live session: ${sessionSeconds}s (total now: ${totalSeconds}s)")
                }
            } else {
                Log.d("ScreenTimeTracker", "No live session - isScreenOn: $isScreenOn, lastScreenOnTime: $lastScreenOnTime")
            }

            // Return as integer (already in full seconds)
            promise.resolve(totalSeconds.toInt())
        } catch (e: Exception) {
            promise.reject("GET_ERROR", "Failed to get screen time: ${e.message}")
        }
    }


    @ReactMethod
    fun clearTodayScreenTime(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            prefs.edit().apply {
                putLong("totalSecondsToday", 0)
                putLong("pendingSeconds", 0)
                putLong("lastScreenOnTime", 0)
                apply()
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("CLEAR_ERROR", "Failed to clear screen time: ${e.message}")
        }
    }

    /**
     * Set today's screen time (used when loading from Firestore)
     * This ensures native module continues counting from the fetched value
     */
    @ReactMethod
    fun setTodayScreenTime(seconds: Int, promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            val today = getTodayDateString()
            
            // CRITICAL: Set both totalSecondsToday AND lastSavedDate together
            // This ensures getTodayScreenTime() won't reset the value due to date mismatch
            prefs.edit().apply {
                putLong("totalSecondsToday", seconds.toLong())
                putString("lastSavedDate", today) // Update date FIRST to prevent reset
                putLong("pendingSeconds", 0) // Clear pending to avoid double counting
                // Don't reset lastScreenOnTime or isScreenOn - let tracking continue
                apply()
            }
            
            // Check if screen is ON but lastScreenOnTime is not set (resume tracking)
            val powerManager = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
            val isScreenActuallyOn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                powerManager.isInteractive
            } else {
                @Suppress("DEPRECATION")
                powerManager.isScreenOn
            }
            
            val lastScreenOnTime = prefs.getLong("lastScreenOnTime", 0)
            val isScreenOn = prefs.getBoolean("isScreenOn", false)
            Log.d("ScreenTimeTracker", "setTodayScreenTime - PowerManager: $isScreenActuallyOn, lastScreenOnTime: $lastScreenOnTime, isScreenOn: $isScreenOn")
            
            // ALWAYS update screen state if screen is actually ON (force resume)
            if (isScreenActuallyOn) {
                val now = System.currentTimeMillis()
                prefs.edit().apply {
                    putLong("lastScreenOnTime", now)
                    putBoolean("isScreenOn", true)
                    apply()
                }
                Log.d("ScreenTimeTracker", "✅ Screen is ON - forcing tracking resume at $now after setting ${seconds}s")
            } else {
                Log.d("ScreenTimeTracker", "⚠️ Screen is OFF - tracking will resume when screen turns ON")
            }
            
            Log.d("ScreenTimeTracker", "✅ Set today's screen time: ${seconds}s for date: $today")
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SET_ERROR", "Failed to set screen time: ${e.message}")
        }
    }

    @ReactMethod
    fun isServiceRunning(promise: Promise) {
        try {
            // Use SharedPreferences flag for reliable service status
            // (getRunningServices is deprecated and unreliable on Android 8+)
            val prefs = reactApplicationContext.getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            val isActive = prefs.getBoolean("isServiceActive", false)
            promise.resolve(isActive)
        } catch (e: Exception) {
            Log.e("ScreenTimeTracker", "Failed to check service status", e)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun isIgnoringBatteryOptimizations(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val context = reactApplicationContext
                val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
                val packageName = context.packageName
                val isIgnoring = pm.isIgnoringBatteryOptimizations(packageName)
                promise.resolve(isIgnoring)
            } else {
                // On older versions there is no battery optimization feature
                promise.resolve(true)
            }
        } catch (e: Exception) {
            promise.reject("BATTERY_OPT_ERROR", "Failed to check battery optimizations: ${e.message}")
        }
    }

    @ReactMethod
    fun requestIgnoreBatteryOptimizations(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val context = reactApplicationContext
                val packageName = context.packageName
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = android.net.Uri.parse("package:$packageName")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(intent)
                promise.resolve(true)
            } else {
                promise.resolve(true)
            }
        } catch (e: Exception) {
            promise.reject("BATTERY_OPT_REQUEST_ERROR", "Failed to request ignore battery optimizations: ${e.message}")
        }
    }

    @Suppress("DEPRECATION")
    override fun onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy()
        if (isReceiverRegistered) {
            try {
                reactApplicationContext.unregisterReceiver(screenReceiver)
                isReceiverRegistered = false
            } catch (e: Exception) {
                // Already unregistered
            }
        }
    }
    
    /**
     * Get today's date in YYYY-MM-DD format for date comparison
     */
    private fun getTodayDateString(): String {
        val dateFormat = SimpleDateFormat("yyyy-MM-dd", Locale.getDefault())
        return dateFormat.format(Date())
    }
}
