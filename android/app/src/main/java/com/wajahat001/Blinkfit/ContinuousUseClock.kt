package com.wajahat001.blinkfit

import android.content.SharedPreferences
import android.os.Build
import android.os.PowerManager

/**
 * ContinuousUseClock
 *
 * The single wall-clock source for the native continuous-use schedule.
 *
 * Instead of adding small timer deltas (which stop during Doze, drift when the
 * process is backgrounded, and reset whenever the service is recreated), the
 * clock stores:
 *
 *  - `continuousAccumulatedSeconds`: usage already banked from earlier on-screen
 *    segments, and
 *  - `continuousSessionStartedAt`: the wall-clock instant the current on-screen
 *    segment began (0 while the screen is off).
 *
 * Elapsed usage is always derived as `accumulated + (now - sessionStartedAt)`.
 * That makes the clock immune to backgrounding, app switching, process death
 * and a late service start. If a persisted session is older than
 * [MAX_SESSION_AGE_MS] it is treated as stale and restarted, so a reboot can
 * never inherit yesterday's clock and lock the user at login.
 */
object ContinuousUseClock {

    /** A session older than this cannot be a single continuous session. */
    private const val MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000L

    fun isScreenInteractive(context: android.content.Context): Boolean {
        val powerManager = context.getSystemService(android.content.Context.POWER_SERVICE) as PowerManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
            powerManager.isInteractive
        } else {
            @Suppress("DEPRECATION")
            powerManager.isScreenOn
        }
    }

    /** Total continuous screen-on seconds including the live segment. */
    fun elapsedSeconds(prefs: SharedPreferences, now: Long): Long {
        val accumulated = prefs.getLong(ScreenTimeService.KEY_CONTINUOUS_ACCUMULATED, 0)
            .coerceAtLeast(0)
        val startedAt = prefs.getLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
        if (startedAt !in 1..now) return accumulated
        if (now - startedAt > MAX_SESSION_AGE_MS) return accumulated
        return accumulated + (now - startedAt) / 1000
    }

    /** Begin a live segment if one is not already running. */
    fun ensureRunning(prefs: SharedPreferences, now: Long) {
        val startedAt = prefs.getLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
        if (startedAt in 1..now && now - startedAt <= MAX_SESSION_AGE_MS) return
        prefs.edit()
            .putLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, now)
            .apply()
    }

    /** Bank the current live segment. Call when the screen turns off. */
    fun pause(prefs: SharedPreferences, now: Long) {
        val startedAt = prefs.getLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
        if (startedAt !in 1..now) return
        val liveSeconds = (now - startedAt) / 1000
        if (now - startedAt > MAX_SESSION_AGE_MS) {
            // A stale session must not flood the counter after a reboot.
            prefs.edit()
                .putLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
                .apply()
            return
        }
        val accumulated = prefs.getLong(ScreenTimeService.KEY_CONTINUOUS_ACCUMULATED, 0)
            .coerceAtLeast(0)
        prefs.edit()
            .putLong(ScreenTimeService.KEY_CONTINUOUS_ACCUMULATED, accumulated + liveSeconds)
            .putLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
            .apply()
    }

    /**
     * Resume counting after the screen comes back on. A screen-off gap that is
     * at least the long-break threshold resets continuous use; a quick glance
     * away does not.
     */
    fun resume(prefs: SharedPreferences, now: Long, demoMode: Boolean) {
        val startedAt = prefs.getLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, 0)
        if (startedAt in 1..now && now - startedAt <= MAX_SESSION_AGE_MS) return

        val resetAfterMs = if (demoMode) {
            ScreenTimeService.DEMO_LONG_BREAK_RESET_MS
        } else {
            ScreenTimeService.LONG_BREAK_RESET_MS
        }
        val lastScreenOff = prefs.getLong(ScreenTimeService.KEY_LAST_SCREEN_OFF, 0)
        if (lastScreenOff in 1..now && now - lastScreenOff >= resetAfterMs) {
            reset(prefs, now, screenOn = true)
        } else {
            prefs.edit()
                .putLong(ScreenTimeService.KEY_CONTINUOUS_SESSION_START, now)
                .apply()
        }
    }

    /** Start a completely fresh continuous-use window. */
    fun reset(prefs: SharedPreferences, now: Long, screenOn: Boolean) {
        prefs.edit()
            .putLong(ScreenTimeService.KEY_CONTINUOUS_ACCUMULATED, 0)
            .putLong(
                ScreenTimeService.KEY_CONTINUOUS_SESSION_START,
                if (screenOn) now else 0
            )
            .putInt(ScreenTimeService.KEY_DISTANCE_REMINDER_BUCKET, 0)
            .putInt(ScreenTimeService.KEY_BREAK_REMINDER_BUCKET, 0)
            .apply()
    }

    /** Number of whole reminder intervals that have elapsed. */
    fun reminderBucket(elapsedSeconds: Long, intervalSeconds: Long): Int {
        if (elapsedSeconds <= 0 || intervalSeconds <= 0) return 0
        return (elapsedSeconds / intervalSeconds).toInt()
    }
}
