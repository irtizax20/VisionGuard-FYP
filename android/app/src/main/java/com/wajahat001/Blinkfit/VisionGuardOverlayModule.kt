package com.wajahat001.blinkfit

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class VisionGuardOverlayModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "VisionGuardOverlay"
    }

    /** True when the user has granted "Display over other apps". */
    @ReactMethod
    fun hasOverlayPermission(promise: Promise) {
        try {
            val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Settings.canDrawOverlays(reactApplicationContext)
            } else {
                true
            }
            promise.resolve(granted)
        } catch (e: Exception) {
            promise.reject("PERMISSION_CHECK_FAILED", e.message, e)
        }
    }

    /** Opens the system screen that grants "Display over other apps". */
    @ReactMethod
    fun openOverlaySettings(promise: Promise) {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${reactApplicationContext.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SETTINGS_FAILED", e.message, e)
        }
    }

    /** True when the runtime camera permission has been granted. */
    @ReactMethod
    fun hasCameraPermission(promise: Promise) {
        try {
            val granted = ContextCompat.checkSelfPermission(
                reactApplicationContext,
                Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED
            promise.resolve(granted)
        } catch (e: Exception) {
            promise.reject("PERMISSION_CHECK_FAILED", e.message, e)
        }
    }

    /** True while the foreground monitoring service reports itself active. */
    @ReactMethod
    fun isServiceActive(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences(
                VisionGuardOverlayService.METRICS_PREFS,
                android.content.Context.MODE_PRIVATE
            )
            promise.resolve(
                prefs.getBoolean(VisionGuardOverlayService.KEY_SERVICE_ACTIVE, false)
            )
        } catch (e: Exception) {
            promise.reject("STATE_CHECK_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun startOverlayService(promise: Promise) {
        val context = reactApplicationContext
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            promise.reject("PERMISSION_DENIED", "SYSTEM_ALERT_WINDOW permission is required")
            return
        }

        try {
            val intent = Intent(context, VisionGuardOverlayService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SERVICE_ERROR", e.message)
        }
    }

    @ReactMethod
    fun stopOverlayService(promise: Promise) {
        try {
            val context = reactApplicationContext
            val intent = Intent(context, VisionGuardOverlayService::class.java)
            context.stopService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SERVICE_ERROR", e.message)
        }
    }

    @ReactMethod
    fun setDemoMode(isDemo: Boolean, promise: Promise) {
        try {
            val context = reactApplicationContext
            val intent = Intent(context, VisionGuardOverlayService::class.java).apply {
                action = VisionGuardOverlayService.ACTION_SET_DEMO_MODE
                putExtra(VisionGuardOverlayService.EXTRA_DEMO_MODE, isDemo)
            }
            context.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SERVICE_ERROR", e.message)
        }
    }

    /**
     * Returns the latest live monitoring readings written by the overlay
     * service. Safe to call even when the service has never run: `available`
     * will be false.
     */
    @ReactMethod
    fun getMonitoringSnapshot(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences(
                VisionGuardOverlayService.METRICS_PREFS,
                android.content.Context.MODE_PRIVATE
            )
            val updatedAt = prefs.getLong(VisionGuardOverlayService.KEY_UPDATED_AT, 0L)
            val snapshot = Arguments.createMap().apply {
                putBoolean("available", updatedAt > 0L)
                putBoolean(
                    "serviceActive",
                    prefs.getBoolean(VisionGuardOverlayService.KEY_SERVICE_ACTIVE, false)
                )
                putInt(
                    "distanceCm",
                    prefs.getInt(VisionGuardOverlayService.KEY_DISTANCE_CM, -1)
                )
                putInt(
                    "blinkRate",
                    prefs.getInt(VisionGuardOverlayService.KEY_BLINK_RATE, -1)
                )
                putInt(
                    "fatigueScore",
                    prefs.getInt(VisionGuardOverlayService.KEY_FATIGUE_SCORE, 0)
                )
                putDouble(
                    "rednessIndex",
                    prefs.getFloat(VisionGuardOverlayService.KEY_REDNESS_INDEX, 0f).toDouble()
                )
                putInt(
                    "drowsyEvents",
                    prefs.getInt(VisionGuardOverlayService.KEY_DROWSY_EVENTS, 0)
                )
                putBoolean(
                    "facePresent",
                    prefs.getBoolean(VisionGuardOverlayService.KEY_FACE_PRESENT, false)
                )
                putDouble(
                    "confidence",
                    prefs.getFloat(VisionGuardOverlayService.KEY_CONFIDENCE, 0f).toDouble()
                )
                putDouble(
                    "distanceConfidence",
                    prefs.getFloat(VisionGuardOverlayService.KEY_DISTANCE_CONFIDENCE, 0f).toDouble()
                )
                putDouble(
                    "perclos",
                    prefs.getFloat(VisionGuardOverlayService.KEY_PERCLOS, 0f).toDouble()
                )
                putDouble(
                    "blinkQuality",
                    prefs.getFloat(VisionGuardOverlayService.KEY_BLINK_QUALITY, 1f).toDouble()
                )
                putDouble(
                    "headYaw",
                    prefs.getFloat(VisionGuardOverlayService.KEY_HEAD_YAW, 0f).toDouble()
                )
                putDouble(
                    "headRoll",
                    prefs.getFloat(VisionGuardOverlayService.KEY_HEAD_ROLL, 0f).toDouble()
                )
                putDouble("updatedAt", updatedAt.toDouble())
            }
            promise.resolve(snapshot)
        } catch (e: Exception) {
            promise.reject("SNAPSHOT_FAILED", e.message, e)
        }
    }

    /**
     * Start camera-verified exercise tracking in the background service. The
     * service already owns the front camera, so the exercise screen can read
     * verified progress from it instead of running a second camera session.
     */
    @ReactMethod
    fun startExerciseVerification(exerciseId: Int, durationSeconds: Int, promise: Promise) {
        try {
            val intent = Intent(reactApplicationContext, VisionGuardOverlayService::class.java).apply {
                action = VisionGuardOverlayService.ACTION_START_EXERCISE_VERIFICATION
                putExtra(VisionGuardOverlayService.EXTRA_EXERCISE_ID, exerciseId)
                putExtra(VisionGuardOverlayService.EXTRA_EXERCISE_DURATION, durationSeconds)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactApplicationContext.startForegroundService(intent)
            } else {
                reactApplicationContext.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("EXERCISE_START_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun stopExerciseVerification(promise: Promise) {
        try {
            val intent = Intent(reactApplicationContext, VisionGuardOverlayService::class.java).apply {
                action = VisionGuardOverlayService.ACTION_STOP_EXERCISE_VERIFICATION
            }
            reactApplicationContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("EXERCISE_STOP_FAILED", e.message, e)
        }
    }

    /** Latest verified-exercise progress written by the camera service. */
    @ReactMethod
    fun getExerciseProgress(promise: Promise) {
        try {
            val prefs = reactApplicationContext.getSharedPreferences(
                VisionGuardOverlayService.METRICS_PREFS,
                android.content.Context.MODE_PRIVATE
            )
            val result = Arguments.createMap().apply {
                putBoolean(
                    "active",
                    prefs.getBoolean(VisionGuardOverlayService.KEY_EXERCISE_ACTIVE, false)
                )
                putInt(
                    "exerciseId",
                    prefs.getInt(VisionGuardOverlayService.KEY_EXERCISE_ID, 0)
                )
                putInt(
                    "totalSeconds",
                    prefs.getInt(VisionGuardOverlayService.KEY_EXERCISE_TOTAL_SECONDS, 0)
                )
                putInt(
                    "verifiedSeconds",
                    prefs.getInt(VisionGuardOverlayService.KEY_EXERCISE_VERIFIED_SECONDS, 0)
                )
                putDouble(
                    "progress",
                    prefs.getFloat(VisionGuardOverlayService.KEY_EXERCISE_PROGRESS, 0f).toDouble()
                )
                putString(
                    "state",
                    prefs.getString(VisionGuardOverlayService.KEY_EXERCISE_STATE, "bad")
                )
                putString(
                    "metric",
                    prefs.getString(VisionGuardOverlayService.KEY_EXERCISE_METRIC, "")
                )
                putString(
                    "message",
                    prefs.getString(VisionGuardOverlayService.KEY_EXERCISE_MESSAGE, "")
                )
                putDouble(
                    "updatedAt",
                    prefs.getLong(VisionGuardOverlayService.KEY_EXERCISE_UPDATED_AT, 0L).toDouble()
                )
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("EXERCISE_READ_FAILED", e.message, e)
        }
    }

    /**
     * One-point distance calibration. The user holds the phone at a known
     * distance and the service scales its focal length so future readings match.
     */
    @ReactMethod
    fun calibrateDistance(knownDistanceCm: Double, promise: Promise) {
        try {
            val intent = Intent(reactApplicationContext, VisionGuardOverlayService::class.java).apply {
                action = VisionGuardOverlayService.ACTION_CALIBRATE_DISTANCE
                putExtra(VisionGuardOverlayService.EXTRA_KNOWN_DISTANCE_CM, knownDistanceCm.toFloat())
            }
            reactApplicationContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("CALIBRATION_FAILED", e.message, e)
        }
    }
}
