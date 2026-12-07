package com.wajahat001.blinkfit

import android.app.*
import android.app.ActivityManager.RunningAppProcessInfo
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.*
import java.util.concurrent.Executors

class ScreenTimeService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val ACTION_SYNC_NOW = "com.wajahat001.blinkfit.SYNC_NOW"
        const val ACTION_UPDATE_INTERVAL = "com.wajahat001.blinkfit.UPDATE_INTERVAL"
        const val ACTION_END_REST = "com.wajahat001.blinkfit.END_REST"
        const val ACTION_REFRESH_PARENTAL = "com.wajahat001.blinkfit.REFRESH_PARENTAL"
        const val ACTION_CLEAR_PARENTAL_LOCK = "com.wajahat001.blinkfit.CLEAR_PARENTAL_LOCK"
        const val ACTION_CHECK_NOW = "com.wajahat001.blinkfit.CHECK_NOW"
        const val ACTION_TRIGGER_REST = "com.wajahat001.blinkfit.TRIGGER_REST"
        const val ACTION_SET_NETWORK_PAUSED = "com.wajahat001.blinkfit.SET_NETWORK_PAUSED"

        const val EXTRA_ALLOW_TODAY = "extra_allow_today"
        const val EXTRA_DURATION_SECONDS = "extra_duration_seconds"
        const val EXTRA_NETWORK_PAUSED = "extra_network_paused"

        /**
         * The single reminder schedule. The React Native side mirrors these
         * values in `constants/screenTimeSchedule.ts`; change both together.
         *
         * Normal: distance every 30 min, break every 60 min, lock after 2 h.
         * Demo:   distance every 30 s,  break every 60 s,  lock after 2 min.
         */
        const val DISTANCE_REMINDER_SECONDS = 30 * 60L
        const val BREAK_REMINDER_SECONDS = 60 * 60L
        const val CONTINUOUS_LIMIT_SECONDS = 2 * 60 * 60L
        const val REST_DURATION_SECONDS = 5 * 60
        const val LONG_BREAK_RESET_MS = 5 * 60 * 1000L

        const val DEMO_DISTANCE_REMINDER_SECONDS = 30L
        const val DEMO_BREAK_REMINDER_SECONDS = 60L
        const val DEMO_CONTINUOUS_LIMIT_SECONDS = 2 * 60L
        const val DEMO_REST_DURATION_SECONDS = 30
        const val DEMO_LONG_BREAK_RESET_MS = 30 * 1000L

        const val KEY_DEMO_MODE = "enforcedBreakDemoMode"

        /**
         * The continuous-use clock is anchored to a persisted wall-clock session
         * start. Computing elapsed time from that anchor (instead of adding
         * small timer deltas) means backgrounding, doze, app switching and even
         * a service restart can never drift or lose time.
         */
        const val KEY_CONTINUOUS_SESSION_START = "continuousSessionStartedAt"
        const val KEY_CONTINUOUS_ACCUMULATED = "continuousAccumulatedSeconds"
        const val KEY_CONTINUOUS_LAST_TICK = "continuousLastTick"
        const val KEY_DISTANCE_REMINDER_BUCKET = "distanceReminderBucket"
        const val KEY_BREAK_REMINDER_BUCKET = "breakReminderBucket"
        const val KEY_SCREEN_WAS_ON = "screenWasOn"
        const val KEY_LAST_SCREEN_OFF = "lastScreenOffTime"
        const val KEY_REST_LOCK_UNTIL = "restLockUntil"
        const val KEY_ENFORCED_BREAK_ARMED = "enforcedBreakArmed"

        // Guardian controls mirrored from Firestore into native preferences.
        const val KEY_PARENTAL_LIMIT_ENABLED = "parentalLimitEnabled"
        const val KEY_PARENTAL_LIMIT_HOURS = "parentalLimitHours"
        const val KEY_PARENTAL_LOCKED = "parentalLocked"
        const val KEY_PARENTAL_LOCK_REASON = "parentalLockReason"
        const val KEY_PARENTAL_LOCK_SOURCE = "parentalLockSource"
        const val KEY_PARENTAL_UNLOCK_DATE = "parentalLimitUnlockedDate"
        const val KEY_NETWORK_PAUSED = "networkPaused"
        const val KEY_SYNC_UID = "syncUid"
        const val KEY_SYNC_API_KEY = "syncApiKey"
        const val KEY_SYNC_REFRESH_TOKEN = "syncRefreshToken"
        const val KEY_SYNC_ID_TOKEN = "syncIdToken"
        const val KEY_SYNC_ID_TOKEN_SAVED_AT = "syncIdTokenSavedAt"

        /** A session older than this cannot be a single continuous session. */
        private const val MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000L

        private const val CHECK_INTERVAL_MS = 10 * 1000L
        private const val NORMAL_CHECK_INTERVAL_MS = 30 * 1000L
        private const val REMOTE_POLL_INTERVAL_MS = 5 * 1000L
        private const val STORED_ID_TOKEN_MAX_AGE_MS = 45 * 60 * 1000L
        private const val FIRESTORE_PROJECT_ID = "vision-guard-f0daa"
        private const val ALARM_REQUEST_CODE = 4201
        private const val RESTART_REQUEST_CODE = 4202
    }

    private var syncTimer: Timer? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var breakCheckScheduled = false
    private val breakCheckRunnable = object : Runnable {
        override fun run() {
            if (!breakCheckScheduled) return
            val prefs = prefs()
            if (ContinuousUseClock.isScreenInteractive(this@ScreenTimeService)) {
                wakeLock?.let {
                    if (!it.isHeld) {
                        it.acquire(10 * 60 * 1000L)
                    }
                }
            }
            checkBreakReminder()
            val delay = if (prefs.getBoolean(KEY_DEMO_MODE, false)) {
                CHECK_INTERVAL_MS
            } else {
                NORMAL_CHECK_INTERVAL_MS
            }
            mainHandler.postDelayed(this, delay)
        }
    }
    private val remotePollRunnable = object : Runnable {
        override fun run() {
            if (!breakCheckScheduled) return
            maybePollParentalStateFromFirestore()
            mainHandler.postDelayed(this, REMOTE_POLL_INTERVAL_MS)
        }
    }
    private var screenStateReceiver: ScreenStateReceiver? = null
    private val remoteExecutor = Executors.newSingleThreadExecutor()
    private var cachedIdToken: String? = null
    private var cachedIdTokenExpiresAt: Long = 0L
    private var lastRemotePollAt: Long = 0L
    @Volatile
    private var isRemotePolling: Boolean = false
    private var tts: TextToSpeech? = null
    private var wakeLock: PowerManager.WakeLock? = null
    
    // Helper function to check if app is in foreground
    private fun isAppInForeground(): Boolean {
        if (AppVisibility.isForeground) return true
        val activityManager = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val appProcesses = activityManager.runningAppProcesses ?: return false

        val packageName = packageName
        for (appProcess in appProcesses) {
            if (appProcess.importance == RunningAppProcessInfo.IMPORTANCE_FOREGROUND &&
                appProcess.processName == packageName) {
                return true
            }
        }
        return false
    }
    
    private val CHANNEL_ID = "ScreenTimeTrackerChannel"
    private val BREAK_CHANNEL_ID = "ScreenBreakReminderChannel"
    private val LOCK_CHANNEL_ID = "VisionGuardLockChannel"
    private val NOTIFICATION_ID = 1001
    private val BREAK_NOTIFICATION_ID = 1002
    private val LOCK_NOTIFICATION_ID = 1003

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()

        // Acquire partial wake lock to keep timers running
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "BlinkFit::ScreenTimeWakeLock"
        )
        // Acquire with 10 minute timeout (will be renewed periodically)
        wakeLock?.acquire(10 * 60 * 1000L)
        Log.d("ScreenTimeService", "WakeLock acquired with 10-minute timeout")

        // Initialize TextToSpeech
        tts = TextToSpeech(this, this)

        // Register ScreenStateReceiver inside the foreground service itself so
        // screen ON/OFF/UNLOCK events survive app swipe-away and boot restarts.
        try {
            val receiver = ScreenStateReceiver()
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            registerReceiver(receiver, filter)
            screenStateReceiver = receiver
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not register ScreenStateReceiver", e)
        }

        // Mark service as running
        try {
            val prefs = getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            prefs.edit().putBoolean("isServiceActive", true).apply()

            // The continuous-use clock is wall-clock based. If the screen is on
            // and the user is still signed in, resume the persisted session;
            // otherwise leave it paused so a restart cannot invent usage.
            val now = System.currentTimeMillis()
            prefs.edit().putLong(KEY_CONTINUOUS_LAST_TICK, now).apply()
            if (prefs.getBoolean(KEY_ENFORCED_BREAK_ARMED, false) &&
                ContinuousUseClock.isScreenInteractive(this)
            ) {
                ContinuousUseClock.resume(
                    prefs,
                    now,
                    prefs.getBoolean(KEY_DEMO_MODE, false)
                )
            } else {
                ContinuousUseClock.pause(prefs, now)
            }
            scheduleNextCheck(now)
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Error marking service active", e)
        }

        // Android 14+ (API 34+) requires foreground service type to be specified
        // Note: Build.VERSION_CODES.UPSIDE_DOWN_CAKE = 34 (Android 14)
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                startForeground(
                    NOTIFICATION_ID,
                    createNotification(),
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
                Log.d("ScreenTimeService", "✅ Foreground service started with DATA_SYNC type (Android 14+)")
            } catch (e: Exception) {
                Log.e("ScreenTimeService", "❌ Failed to start foreground with type, falling back to legacy", e)
                startForeground(NOTIFICATION_ID, createNotification())
            }
        } else {
            startForeground(NOTIFICATION_ID, createNotification())
            Log.d("ScreenTimeService", "✅ Foreground service started (legacy mode)")
        }
        
        startPeriodicSync()
        startBreakReminderCheck()
        restoreActiveRest()

        Log.d("ScreenTimeService", "Service created and started")
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            // Read language preference from SharedPreferences
            val prefs = getSharedPreferences("TTSSettings", Context.MODE_PRIVATE)
            val language = prefs.getString("tts_language", "english") ?: "english"
            
            val locale = when (language) {
                "urdu" -> Locale("ur", "PK")
                else -> Locale.US
            }
            
            Log.d("ScreenTimeService", "🌍 Setting TTS language to: $language")
            
            val result = tts?.setLanguage(locale)
            if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                Log.e("ScreenTimeService", "TTS language not supported: $language")
            } else {
                // Set audio stream to ALARM to work in background
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {
                        Log.d("ScreenTimeService", "TTS started speaking")
                    }

                    override fun onDone(utteranceId: String?) {
                        Log.d("ScreenTimeService", "TTS finished speaking")
                    }

                    override fun onError(utteranceId: String?) {
                        Log.e("ScreenTimeService", "TTS error occurred")
                    }
                })
                Log.d("ScreenTimeService", "TTS initialized successfully with locale: ${locale.displayLanguage}")
            }
        } else {
            Log.e("ScreenTimeService", "TTS initialization failed")
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            when (intent?.action) {
                ACTION_SYNC_NOW -> {
                    Log.d("ScreenTimeService", "Received ACTION_SYNC_NOW - syncing immediately")
                    syncToFirebase()
                }
                ACTION_UPDATE_INTERVAL -> {
                    Log.d("ScreenTimeService", "Received ACTION_UPDATE_INTERVAL - restarting break timer")
                    endRest()
                    restartBreakReminderCheck()
                    checkBreakReminder()
                }
                ACTION_END_REST -> {
                    Log.d("ScreenTimeService", "Received ACTION_END_REST - clearing active rest")
                    endRest()
                }
                ACTION_TRIGGER_REST -> {
                    val demoMode = prefs().getBoolean(KEY_DEMO_MODE, false)
                    val requestedSec = intent.getIntExtra(EXTRA_DURATION_SECONDS, -1)
                    val duration = if (requestedSec > 0) {
                        requestedSec
                    } else if (demoMode) {
                        DEMO_REST_DURATION_SECONDS
                    } else {
                        REST_DURATION_SECONDS
                    }
                    Log.d("ScreenTimeService", "Received ACTION_TRIGGER_REST duration=${duration}s")
                    ContinuousUseClock.reset(prefs(), System.currentTimeMillis(), screenOn = false)
                    showScreenLock(duration)
                    scheduleNextCheck(System.currentTimeMillis(), 0L)
                }
                ACTION_SET_NETWORK_PAUSED -> {
                    val paused = intent.getBooleanExtra(EXTRA_NETWORK_PAUSED, false)
                    applyNetworkPausedState(paused, alwaysCheck = true)
                }
                ACTION_REFRESH_PARENTAL -> {
                    Log.d("ScreenTimeService", "Received ACTION_REFRESH_PARENTAL")
                    checkBreakReminder()
                    maybePollParentalStateFromFirestore(force = true)
                }
                ACTION_CLEAR_PARENTAL_LOCK -> {
                    val allowToday = intent.getBooleanExtra(EXTRA_ALLOW_TODAY, false)
                    Log.d("ScreenTimeService", "Received ACTION_CLEAR_PARENTAL_LOCK allowToday=$allowToday")
                    clearParentalLock(allowToday)
                }
                ACTION_CHECK_NOW -> {
                    Log.d("ScreenTimeService", "Received ACTION_CHECK_NOW - running scheduled check")
                    checkBreakReminder()
                    maybePollParentalStateFromFirestore()
                }
            }
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Error handling onStartCommand", e)
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    /**
     * Swiping the app away from Recents kills the React Native process. The
     * foreground service normally survives, but OEM task cleaners may stop it
     * too. Schedule a restart so monitoring and an active lock recover without
     * the user reopening the app.
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        Log.d("ScreenTimeService", "Task removed - scheduling service restart")
        scheduleRestart()
        super.onTaskRemoved(rootIntent)
    }

    private fun scheduleRestart(delayMs: Long = 2_000L) {
        try {
            if (!prefs().getBoolean(KEY_ENFORCED_BREAK_ARMED, false)) return
            val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(this, ScreenTimeAlarmReceiver::class.java).apply {
                action = ScreenTimeAlarmReceiver.ACTION_RESTART
            }
            val pendingIntent = PendingIntent.getBroadcast(
                this,
                RESTART_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                !alarmManager.canScheduleExactAlarms()
            ) {
                alarmManager.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    System.currentTimeMillis() + delayMs.coerceAtLeast(1_000L),
                    pendingIntent
                )
            } else {
                alarmManager.setExactAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    System.currentTimeMillis() + delayMs.coerceAtLeast(1_000L),
                    pendingIntent
                )
            }
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not schedule restart", e)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            
            // Low priority channel for foreground service notification
            val serviceChannel = NotificationChannel(
                CHANNEL_ID,
                "Screen Time Tracker",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Tracking your screen time in background"
                setShowBadge(false)
            }
            notificationManager.createNotificationChannel(serviceChannel)

            // High priority channel for break reminders
            val breakChannel = NotificationChannel(
                BREAK_CHANNEL_ID,
                "Screen Break Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Reminds you to take screen breaks"
                setShowBadge(true)
                enableVibration(true)
                enableLights(true)
            }
            notificationManager.createNotificationChannel(breakChannel)

            // Max-priority channel for a guardian lock. Android shows this as a
            // full-screen intent when the screen is locked or the app is in the
            // background, which brings the child back to VisionGuard.
            val lockChannel = NotificationChannel(
                LOCK_CHANNEL_ID,
                "VisionGuard device lock",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Shown when a parent or guardian locks this device"
                setShowBadge(true)
                enableVibration(true)
            }
            notificationManager.createNotificationChannel(lockChannel)
        }
    }

    private fun createNotification(): Notification {
        val notificationIntent = Intent(this, MainActivity::class.java)
        val pendingIntent = PendingIntent.getActivity(
            this, 
            0, 
            notificationIntent,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) 
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            else 
                PendingIntent.FLAG_UPDATE_CURRENT
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("BlinkFit Screen Time Tracker")
            .setContentText("Tracking your screen time...")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun startPeriodicSync() {
        // Sync every 60 seconds using java.util.Timer (only touches SharedPreferences)
        syncTimer = Timer("ScreenTimeSyncTimer", false)
        syncTimer?.scheduleAtFixedRate(object : TimerTask() {
            override fun run() {
                syncToFirebase()
            }
        }, 0L, 60 * 1000L)
    }

    private fun syncToFirebase() {
        try {
            val prefs = getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            
            val pendingSeconds = prefs.getLong("pendingSeconds", 0)
            
            if (pendingSeconds == 0L) {
                Log.d("ScreenTimeService", "No pending seconds to sync")
                return
            }

            // Move pending seconds to total and set sync flag
            // React Native will handle Firebase sync
            val currentTotal = prefs.getLong("totalSecondsToday", 0)
            val newTotal = currentTotal + pendingSeconds
            
            prefs.edit().apply {
                putLong("totalSecondsToday", newTotal)
                putLong("pendingSeconds", 0)
                putLong("lastSyncTime", System.currentTimeMillis())
                putBoolean("needsSync", true)
                apply()
            }
            
            Log.d("ScreenTimeService", "Accumulated $pendingSeconds seconds. Total today: $newTotal sec. React Native will sync to Firebase.")

        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Error in syncToFirebase: ${e.message}")
        }
    }

    private fun startBreakReminderCheck() {
        // Run on mainHandler so WindowManager and CountDownTimer always have a
        // Looper, and tick every 10s in demo mode (30s in normal mode) so short
        // demo intervals never lag by a full minute.
        breakCheckScheduled = true
        mainHandler.removeCallbacks(breakCheckRunnable)
        mainHandler.post(breakCheckRunnable)
        mainHandler.removeCallbacks(remotePollRunnable)
        mainHandler.post(remotePollRunnable)
        Log.d("ScreenTimeService", "✅ Main-thread break reminder loop started")
    }

    private fun restartBreakReminderCheck() {
        mainHandler.removeCallbacks(breakCheckRunnable)
        mainHandler.removeCallbacks(remotePollRunnable)
        startBreakReminderCheck()
        Log.d("ScreenTimeService", "Break reminder loop restarted")
    }

    private var screenLockView: ScreenLockView? = null

    private fun prefs(): SharedPreferences =
        getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)

    /**
     * Continuous-use clock.
     *
     * Elapsed time is derived from a persisted wall-clock session start (see
     * [ContinuousUseClock]) instead of being accumulated from small timer
     * deltas. Backgrounding, Doze, app switching, process death and a late
     * service start therefore cannot lose or fabricate usage.
     */
    private fun continuousUseSeconds(prefs: SharedPreferences, now: Long): Long =
        ContinuousUseClock.elapsedSeconds(prefs, now)

    private fun resetContinuousClock(
        prefs: SharedPreferences,
        now: Long = System.currentTimeMillis(),
    ) {
        ContinuousUseClock.reset(prefs, now, ContinuousUseClock.isScreenInteractive(this))
    }

    private fun checkBreakReminder() {
        try {
            Log.d("ScreenTimeService", "checkBreakReminder() called")
            val prefs = prefs()
            val now = System.currentTimeMillis()

            // Never lock a signed-out device. The RN layer arms this only after
            // login, so the boot-started service cannot cover the login screen.
            if (!prefs.getBoolean(KEY_ENFORCED_BREAK_ARMED, false)) {
                ContinuousUseClock.pause(prefs, now)
                cancelNextCheck()
                return
            }

            // Only count time while the screen is actually ON. Prefer the live
            // PowerManager state so a stale `isScreenOn` flag cannot make an
            // off-screen device accumulate usage.
            val isScreenActuallyOn = ContinuousUseClock.isScreenInteractive(this)
            if (!isScreenActuallyOn) {
                ContinuousUseClock.pause(prefs, now)
                Log.d("ScreenTimeService", "Screen is OFF - continuous clock paused")
                return
            }

            // Guardian lock and daily limit take priority over the 20-20-20 and
            // 2-hour reminders. This overlay has no auto-unlock: only the parent
            // clearing `isLocked` or the limit can remove it.
            if (checkParentalProtection(prefs, now)) {
                scheduleNextCheck(now, continuousUseSeconds(prefs, now))
                return
            }

            // Keep an unfinished rest on screen until its persisted deadline.
            val restUntil = prefs.getLong(KEY_REST_LOCK_UNTIL, 0)
            if (restUntil > now) {
                if (screenLockView?.isLocked != true) {
                    val remaining = (((restUntil - now) + 999) / 1000).coerceAtLeast(1).toInt()
                    showScreenLock(remaining)
                }
                scheduleNextCheck(now, continuousUseSeconds(prefs, now))
                return
            }
            if (restUntil > 0) {
                prefs.edit().remove(KEY_REST_LOCK_UNTIL).apply()
            }

            val demoMode = prefs.getBoolean(KEY_DEMO_MODE, false)
            // Resuming is idempotent; ScreenStateReceiver also calls it, which
            // keeps the clock correct even if a broadcast was missed.
            ContinuousUseClock.resume(prefs, now, demoMode)
            val continuousSeconds = continuousUseSeconds(prefs, now)

            val distanceInterval =
                if (demoMode) DEMO_DISTANCE_REMINDER_SECONDS else DISTANCE_REMINDER_SECONDS
            val breakInterval =
                if (demoMode) DEMO_BREAK_REMINDER_SECONDS else BREAK_REMINDER_SECONDS
            val continuousLimit =
                if (demoMode) DEMO_CONTINUOUS_LIMIT_SECONDS else CONTINUOUS_LIMIT_SECONDS
            val restDuration =
                if (demoMode) DEMO_REST_DURATION_SECONDS else REST_DURATION_SECONDS
            Log.d(
                "ScreenTimeService",
                "Continuous use: ${continuousSeconds}s / ${continuousLimit}s" +
                    (if (demoMode) " (demo)" else "")
            )

            // 2 hours of continuous use -> enforced 5-minute rest lock.
            // In demo mode the same path runs with 2 minutes and 30 seconds.
            if (continuousSeconds >= continuousLimit) {
                Log.d(
                    "ScreenTimeService",
                    "Continuous-use threshold reached. Forcing ${restDuration}s rest lock."
                )
                // Pause the next continuous-use cycle until the rest actually ends
                // so the rest period itself does not consume the next usage window.
                ContinuousUseClock.reset(prefs, now, screenOn = false)
                showScreenLock(restDuration)
                scheduleNextCheck(now, 0L)
                return
            }

            // Distance reminder: every 30 minutes (30 seconds in demo mode).
            val distanceBucket =
                ContinuousUseClock.reminderBucket(continuousSeconds, distanceInterval)
            if (distanceBucket > prefs.getInt(KEY_DISTANCE_REMINDER_BUCKET, 0)) {
                prefs.edit().putInt(KEY_DISTANCE_REMINDER_BUCKET, distanceBucket).apply()
                Log.d("ScreenTimeService", "Distance reminder bucket $distanceBucket reached.")
                // The React Native layer sends the in-app reminder while the app
                // is foreground; only post a system notification in the
                // background to avoid duplicate alerts.
                if (!isAppInForeground()) showBreakReminder("distance")
            }

            // Break reminder: every 60 minutes (60 seconds in demo mode).
            val breakBucket =
                ContinuousUseClock.reminderBucket(continuousSeconds, breakInterval)
            if (breakBucket > prefs.getInt(KEY_BREAK_REMINDER_BUCKET, 0)) {
                prefs.edit().putInt(KEY_BREAK_REMINDER_BUCKET, breakBucket).apply()
                Log.d("ScreenTimeService", "Break reminder bucket $breakBucket reached.")
                if (!isAppInForeground()) showBreakReminder("break")
            }

            scheduleNextCheck(now, continuousSeconds)
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Error checking break reminder", e)
        }
    }

    /**
     * Schedule the next native check with AlarmManager so the schedule still
     * fires when the foreground service is dozing, the app is backgrounded or
     * the process was killed. The timer remains the primary driver; this is a
     * safety net, not a duplicate reminder source (the receiver only sends
     * notifications when no service/overlay is running).
     */
    private fun scheduleNextCheck(
        now: Long = System.currentTimeMillis(),
        continuousSeconds: Long = 0L,
    ) {
        try {
            val prefs = prefs()
            val demoMode = prefs.getBoolean(KEY_DEMO_MODE, false)
            val restUntil = prefs.getLong(KEY_REST_LOCK_UNTIL, 0)
            val nextAt: Long = if (restUntil > now) {
                restUntil + 2_000L
            } else {
                val intervals = longArrayOf(
                    if (demoMode) DEMO_DISTANCE_REMINDER_SECONDS else DISTANCE_REMINDER_SECONDS,
                    if (demoMode) DEMO_BREAK_REMINDER_SECONDS else BREAK_REMINDER_SECONDS,
                    if (demoMode) DEMO_CONTINUOUS_LIMIT_SECONDS else CONTINUOUS_LIMIT_SECONDS,
                )
                var bestSeconds = Long.MAX_VALUE
                for (interval in intervals) {
                    if (interval <= 0L) continue
                    val remainder = continuousSeconds % interval
                    val delta = if (remainder == 0L) interval else interval - remainder
                    if (delta < bestSeconds) bestSeconds = delta
                }
                if (bestSeconds == Long.MAX_VALUE) {
                    now + CHECK_INTERVAL_MS
                } else {
                    now + (bestSeconds.coerceAtLeast(5L) * 1000L) + 2_000L
                }
            }

            val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(this, ScreenTimeAlarmReceiver::class.java).apply {
                action = ScreenTimeAlarmReceiver.ACTION_CHECK
            }
            val pendingIntent = PendingIntent.getBroadcast(
                this,
                ALARM_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                !alarmManager.canScheduleExactAlarms()
            ) {
                alarmManager.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    nextAt,
                    pendingIntent
                )
            } else {
                alarmManager.setExactAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    nextAt,
                    pendingIntent
                )
            }
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not schedule next alarm", e)
        }
    }

    private fun cancelNextCheck() {
        try {
            val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(this, ScreenTimeAlarmReceiver::class.java).apply {
                action = ScreenTimeAlarmReceiver.ACTION_CHECK
            }
            val pendingIntent = PendingIntent.getBroadcast(
                this,
                ALARM_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            alarmManager.cancel(pendingIntent)
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not cancel scheduled alarm", e)
        }
    }

    private fun showScreenLock(durationSeconds: Int = REST_DURATION_SECONDS) {
        val safeDuration = durationSeconds.coerceAtLeast(1)
        prefs().edit()
            .putLong(KEY_REST_LOCK_UNTIL, System.currentTimeMillis() + safeDuration * 1000L)
            .apply()

        mainHandler.post {
            if (screenLockView == null) {
                screenLockView = ScreenLockView(this)
            }
            val wasLocked = screenLockView?.isLocked == true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
                // Without overlay permission, post a full-screen notification and
                // bring the app forward so the React Native blackout barrier runs.
                showRestFullScreenNotification(safeDuration)
                bringAppToForeground("visionguard_rest")
            } else {
                screenLockView?.showLockScreen(safeDuration) {
                    mainHandler.post { endRest() }
                }
            }
            if (!wasLocked) {
                lockDeviceIfAdmin()
                speakBreakReminder("lock")
            }
            AppVisibility.current()?.let { KioskHelper.applyState(it) }
        }
    }

    private fun showRestFullScreenNotification(durationSeconds: Int) {
        try {
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val launchIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra("visionguard_rest", true)
            }
            val pendingIntent = PendingIntent.getActivity(
                this,
                1,
                launchIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            val restLabel = if (durationSeconds < 60) {
                "$durationSeconds seconds"
            } else {
                "${(durationSeconds + 59) / 60} minutes"
            }
            val notification = NotificationCompat.Builder(this, LOCK_CHANNEL_ID)
                .setContentTitle("Forced rest time")
                .setContentText("Rest your eyes for $restLabel. Looking away from every screen relieves strain.")
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setContentIntent(pendingIntent)
                .setFullScreenIntent(pendingIntent, true)
                .setAutoCancel(true)
                .build()
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(LOCK_NOTIFICATION_ID + 1, notification)
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not post rest notification", e)
        }
    }

    private fun showNetworkPausedNotification() {
        try {
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val launchIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra("visionguard_network_paused", true)
            }
            val pendingIntent = PendingIntent.getActivity(
                this,
                2,
                launchIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            val notification = NotificationCompat.Builder(this, LOCK_CHANNEL_ID)
                .setContentTitle("Internet paused by parent")
                .setContentText("A parent or guardian has paused connectivity on this device.")
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setContentIntent(pendingIntent)
                .setFullScreenIntent(pendingIntent, true)
                .setAutoCancel(true)
                .build()
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(LOCK_NOTIFICATION_ID + 2, notification)
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not post network-paused notification", e)
        }
    }

    /**
     * If the user granted device-admin access, also lock the phone. The overlay
     * is still waiting when the phone is unlocked, so the rest cannot be skipped
     * by swiping or by switching apps.
     */
    private fun lockDeviceIfAdmin() {
        try {
            val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = ComponentName(this, VisionGuardDeviceAdminReceiver::class.java)
            if (dpm.isAdminActive(admin)) {
                dpm.lockNow()
                Log.d("ScreenTimeService", "Device admin active - phone locked for rest")
            }
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Could not lock device for rest", e)
        }
    }

    private fun restoreActiveRest() {
        val prefs = prefs()
        if (!prefs.getBoolean(KEY_ENFORCED_BREAK_ARMED, false)) return

        // A guardian lock survives a process restart. Re-show it before any
        // timed rest so the child cannot escape by force-stopping the app.
        if (prefs.getBoolean(KEY_PARENTAL_LOCKED, false)) {
            showParentalLock(
                prefs.getString(KEY_PARENTAL_LOCK_REASON, null),
                prefs.getString(KEY_PARENTAL_LOCK_SOURCE, "guardian") ?: "guardian"
            )
            return
        }

        val remainingMs = prefs.getLong(KEY_REST_LOCK_UNTIL, 0) - System.currentTimeMillis()
        if (remainingMs > 0) {
            showScreenLock(((remainingMs + 999) / 1000).toInt())
        }
    }

    /**
     * Returns true when a guardian lock or the daily limit is currently
     * enforcing the device. The lock has no countdown and is only removed by
     * [clearParentalLock], which the React Native layer calls when Firestore
     * says the parent unlocked the child.
     */
    private fun checkParentalProtection(prefs: SharedPreferences, now: Long): Boolean {
        if (prefs.getBoolean(KEY_PARENTAL_LOCKED, false)) {
            if (screenLockView?.isLocked != true || screenLockView?.isParentalLock != true) {
                showParentalLock(
                    prefs.getString(KEY_PARENTAL_LOCK_REASON, null),
                    prefs.getString(KEY_PARENTAL_LOCK_SOURCE, "guardian") ?: "guardian"
                )
            }
            return true
        }

        if (!prefs.getBoolean(KEY_PARENTAL_LIMIT_ENABLED, false)) return false

        val today = SimpleDateFormat("yyyy-MM-dd", Locale.getDefault()).format(Date(now))
        if (prefs.getString(KEY_PARENTAL_UNLOCK_DATE, "") == today) {
            // A guardian explicitly unlocked the child for today. Do not re-lock
            // until the next day or until the limit is changed.
            return false
        }

        val limitHours = prefs.getFloat(KEY_PARENTAL_LIMIT_HOURS, 8f)
        if (limitHours <= 0f) return false

        val usedSeconds = currentDailySeconds(prefs, now)
        val limitSeconds = (limitHours * 3600f).toLong()
        if (usedSeconds < limitSeconds) return false

        val reason =
            "Your daily screen-time limit of ${formatHours(limitHours)} has been reached. " +
                "Ask a parent or guardian to unlock this device."
        prefs.edit()
            .putBoolean(KEY_PARENTAL_LOCKED, true)
            .putString(KEY_PARENTAL_LOCK_REASON, reason)
            .putString(KEY_PARENTAL_LOCK_SOURCE, "limit")
            .apply()
        showParentalLock(reason, "limit")
        showBreakNotification("parental_limit")
        return true
    }

    private fun currentDailySeconds(prefs: SharedPreferences, now: Long): Long {
        val stored = prefs.getLong("totalSecondsToday", 0) + prefs.getLong("pendingSeconds", 0)
        val isScreenOn = prefs.getBoolean("isScreenOn", false)
        val lastScreenOnTime = prefs.getLong("lastScreenOnTime", 0)
        val live = if (isScreenOn && lastScreenOnTime in 1..now) {
            ((now - lastScreenOnTime) / 1000).coerceAtLeast(0)
        } else {
            0
        }
        return stored + live
    }

    private fun formatHours(hours: Float): String {
        return if (hours % 1f == 0f) {
            "${hours.toInt()} hour${if (hours.toInt() == 1) "" else "s"}"
        } else {
            String.format(Locale.US, "%.1f hours", hours)
        }
    }

    private fun showParentalLock(reason: String?, source: String = "guardian") {
        prefs().edit().putString(KEY_PARENTAL_LOCK_SOURCE, source).apply()
        mainHandler.post {
            if (screenLockView == null) {
                screenLockView = ScreenLockView(this)
            }
            val wasLocked = screenLockView?.isLocked == true && screenLockView?.isParentalLock == true
            screenLockView?.showLockScreen(0, parental = true, reason = reason)
            if (!wasLocked) {
                lockDeviceIfAdmin()
                speakBreakReminder("parental")
            }
            // A normal overlay only covers the current task. A full-screen intent
            // notification is the platform-sanctioned way to bring VisionGuard back
            // to the foreground from another app or the lock screen.
            showParentalFullScreenNotification(reason)
            bringAppToForeground()
            AppVisibility.current()?.let { KioskHelper.applyState(it) }
        }
    }

    private fun showParentalFullScreenNotification(reason: String?) {
        try {
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val launchIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra("visionguard_locked", true)
            }
            val pendingIntent = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            val body = reason
                ?: "A parent or guardian has locked this device. Only they can unlock it."
            val notification = NotificationCompat.Builder(this, LOCK_CHANNEL_ID)
                .setContentTitle("Parent has locked this device")
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setContentIntent(pendingIntent)
                .setFullScreenIntent(pendingIntent, true)
                .setOngoing(true)
                .build()
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(LOCK_NOTIFICATION_ID, notification)
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not post parental lock notification", e)
        }
    }

    private fun bringAppToForeground(extraFlag: String = "visionguard_locked") {
        try {
            val intent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(extraFlag, true)
            }
            startActivity(intent)
        } catch (e: Exception) {
            // Android 10+ blocks background activity starts unless the user has
            // granted full-screen-intent permission. The notification above is
            // the sanctioned fallback.
            Log.w("ScreenTimeService", "Background activity start blocked", e)
        }
    }

    private fun applyNetworkPausedState(paused: Boolean, alwaysCheck: Boolean = false) {
        val prefs = prefs()
        val wasPaused = prefs.getBoolean(KEY_NETWORK_PAUSED, false)
        prefs.edit().putBoolean(KEY_NETWORK_PAUSED, paused).apply()

        // Never use the blocking ScreenLockView for Wi-Fi / internet pauses;
        // clean up any leftover network-sourced overlay and present only the
        // internet-connectivity message instead.
        if (screenLockView?.isParentalLock == true &&
            prefs.getString(KEY_PARENTAL_LOCK_SOURCE, "") == "network"
        ) {
            mainHandler.post {
                screenLockView?.unlockScreen()
                AppVisibility.current()?.let { KioskHelper.applyState(it) }
            }
        }

        if (paused && !wasPaused) {
            if (!isAppInForeground()) {
                mainHandler.post {
                    showNetworkPausedNotification()
                    bringAppToForeground("visionguard_network_paused")
                }
            }
        } else if (!paused) {
            cancelLockNotification(LOCK_NOTIFICATION_ID + 2)
        }
        if (alwaysCheck && !paused && prefs.getBoolean(KEY_PARENTAL_LOCKED, false)) {
            mainHandler.post { checkBreakReminder() }
        }
    }

    private fun cancelLockNotification(id: Int = LOCK_NOTIFICATION_ID) {
        try {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.cancel(id)
        } catch (e: Exception) {
            Log.w("ScreenTimeService", "Could not clear notification $id", e)
        }
    }

    /**
     * Remove the guardian lock. `allowToday` records a guardian override so the
     * daily limit does not immediately re-lock the child on the next tick.
     */
    private fun clearParentalLock(allowToday: Boolean) {
        val prefs = prefs()
        val editor = prefs.edit()
            .putBoolean(KEY_PARENTAL_LOCKED, false)
            .remove(KEY_PARENTAL_LOCK_REASON)
            .remove(KEY_PARENTAL_LOCK_SOURCE)
        if (allowToday) {
            editor.putString(
                KEY_PARENTAL_UNLOCK_DATE,
                SimpleDateFormat("yyyy-MM-dd", Locale.getDefault()).format(Date())
            )
        }
        editor.apply()

        cancelLockNotification(LOCK_NOTIFICATION_ID)

        mainHandler.post {
            if (screenLockView?.isParentalLock == true) {
                screenLockView?.unlockScreen()
            }
            AppVisibility.current()?.let { KioskHelper.applyState(it) }
        }
    }

    /**
     * Poll Firestore REST API from the foreground service while the screen is on
     * so parent remote locks and Wi-Fi pauses still arrive even when the child
     * switched to another app or swiped VisionGuard out of Recents.
     */
    private fun maybePollParentalStateFromFirestore(force: Boolean = false) {
        val prefs = prefs()
        if (!prefs.getBoolean(KEY_ENFORCED_BREAK_ARMED, false)) return
        if (!ContinuousUseClock.isScreenInteractive(this)) return

        val now = System.currentTimeMillis()
        if (isRemotePolling || (!force && now - lastRemotePollAt < REMOTE_POLL_INTERVAL_MS)) return

        val uid = prefs.getString(KEY_SYNC_UID, null)?.takeIf { it.isNotBlank() } ?: return
        val apiKey = prefs.getString(KEY_SYNC_API_KEY, null)?.takeIf { it.isNotBlank() } ?: ""
        val refreshToken = prefs.getString(KEY_SYNC_REFRESH_TOKEN, null)?.takeIf { it.isNotBlank() } ?: ""
        val storedIdToken = prefs.getString(KEY_SYNC_ID_TOKEN, null)?.takeIf { it.isNotBlank() }
        if (storedIdToken == null && (apiKey.isBlank() || refreshToken.isBlank())) return

        isRemotePolling = true
        lastRemotePollAt = now

        remoteExecutor.execute {
            try {
                val idToken = obtainIdToken(prefs, apiKey, refreshToken) ?: return@execute
                val docUrl = URL(
                    "https://firestore.googleapis.com/v1/projects/$FIRESTORE_PROJECT_ID/databases/(default)/documents/user/$uid"
                )
                val conn = (docUrl.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 5000
                    readTimeout = 5000
                    setRequestProperty("Authorization", "Bearer $idToken")
                }
                if (conn.responseCode != 200) {
                    if (conn.responseCode == 401) {
                        cachedIdToken = null
                        cachedIdTokenExpiresAt = 0L
                        prefs.edit()
                            .remove(KEY_SYNC_ID_TOKEN)
                            .remove(KEY_SYNC_ID_TOKEN_SAVED_AT)
                            .apply()
                    }
                    Log.w("ScreenTimeService", "Firestore poll HTTP ${conn.responseCode}")
                    conn.disconnect()
                    return@execute
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                conn.disconnect()

                val fields = JSONObject(body).optJSONObject("fields") ?: return@execute
                val remoteLocked = fields.optJSONObject("isLocked")?.optBoolean("booleanValue", false) ?: false
                val remoteNetworkPaused = fields.optJSONObject("networkPaused")?.optBoolean("booleanValue", false) ?: false
                val limitEnabled = fields.optJSONObject("screenTimeLimitEnabled")?.optBoolean("booleanValue", false) ?: false
                val limitObj = fields.optJSONObject("screenTimeLimitHours")
                val limitHours = when {
                    limitObj?.has("doubleValue") == true -> limitObj.optDouble("doubleValue", 8.0).toFloat()
                    limitObj?.has("integerValue") == true -> limitObj.optString("integerValue", "8").toFloatOrNull() ?: 8f
                    else -> prefs.getFloat(KEY_PARENTAL_LIMIT_HOURS, 8f)
                }

                prefs.edit()
                    .putBoolean(KEY_PARENTAL_LIMIT_ENABLED, limitEnabled)
                    .putFloat(KEY_PARENTAL_LIMIT_HOURS, limitHours)
                    .apply()

                val currentLocked = prefs.getBoolean(KEY_PARENTAL_LOCKED, false)
                val lockSource = prefs.getString(KEY_PARENTAL_LOCK_SOURCE, "") ?: ""
                if (remoteLocked) {
                    val reason = "A parent or guardian has locked this device."
                    if (!currentLocked) {
                        prefs.edit()
                            .putBoolean(KEY_PARENTAL_LOCKED, true)
                            .putString(KEY_PARENTAL_LOCK_REASON, reason)
                            .putString(KEY_PARENTAL_LOCK_SOURCE, "guardian")
                            .apply()
                    }
                    if (!currentLocked || screenLockView?.isLocked != true || screenLockView?.isParentalLock != true) {
                        showParentalLock(reason, "guardian")
                    }
                } else if (currentLocked && lockSource == "guardian") {
                    clearParentalLock(allowToday = false)
                }

                applyNetworkPausedState(remoteNetworkPaused)
            } catch (e: Exception) {
                Log.w("ScreenTimeService", "Background parental poll failed", e)
            } finally {
                isRemotePolling = false
            }
        }
    }

    private fun obtainIdToken(
        prefs: SharedPreferences,
        apiKey: String,
        refreshToken: String,
    ): String? {
        val now = System.currentTimeMillis()
        val cached = cachedIdToken
        if (!cached.isNullOrBlank() && now < cachedIdTokenExpiresAt - 60_000L) {
            return cached
        }
        val storedToken = prefs.getString(KEY_SYNC_ID_TOKEN, null)?.takeIf { it.isNotBlank() }
        val savedAt = prefs.getLong(KEY_SYNC_ID_TOKEN_SAVED_AT, 0L)
        if (storedToken != null && savedAt in 1..now && now - savedAt < STORED_ID_TOKEN_MAX_AGE_MS) {
            return storedToken
        }
        if (apiKey.isBlank() || refreshToken.isBlank()) {
            return storedToken
        }
        val url = URL("https://securetoken.googleapis.com/v1/token?key=$apiKey")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 5000
            readTimeout = 5000
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        }
        val payload = "grant_type=refresh_token&refresh_token=${URLEncoder.encode(refreshToken, "UTF-8")}"
        OutputStreamWriter(conn.outputStream).use { it.write(payload) }
        if (conn.responseCode != 200) {
            conn.disconnect()
            return null
        }
        val resp = conn.inputStream.bufferedReader().use { it.readText() }
        conn.disconnect()
        val json = JSONObject(resp)
        val token = json.optString("id_token", "")
        val expiresSec = json.optString("expires_in", "3600").toLongOrNull() ?: 3600L
        if (token.isBlank()) return null
        cachedIdToken = token
        cachedIdTokenExpiresAt = now + expiresSec * 1000L
        return token
    }

    private fun endRest() {
        val prefs = prefs()
        // A guardian lock is not a timed rest. It must only be removed by an
        // explicit unlock, never by a rest ending or a demo-mode toggle.
        if (screenLockView?.isParentalLock == true) {
            prefs.edit().remove(KEY_REST_LOCK_UNTIL).apply()
            return
        }
        val wasResting = (screenLockView?.isLocked == true) || prefs.contains(KEY_REST_LOCK_UNTIL)
        mainHandler.post {
            screenLockView?.unlockScreen()
            AppVisibility.current()?.let { KioskHelper.applyState(it) }
        }
        val now = System.currentTimeMillis()
        prefs.edit().remove(KEY_REST_LOCK_UNTIL).apply()
        if (wasResting && prefs.getBoolean(KEY_ENFORCED_BREAK_ARMED, false)) {
            // Start the next continuous-use cycle cleanly after the rest ends,
            // and immediately re-arm AlarmManager for the next cycle.
            resetContinuousClock(prefs, now)
            scheduleNextCheck(now, 0L)
        }
    }

    private fun showBreakReminder(type: String) {
        try {
            Log.d("ScreenTimeService", "🔔 showBreakReminder($type) called")
            
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            val isScreenOn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                powerManager.isInteractive
            } else {
                @Suppress("DEPRECATION")
                powerManager.isScreenOn
            }

            // Check if app is in foreground
            val isInForeground = isAppInForeground()
            
            // Always show notification
            showBreakNotification(type)

            // Play voice alert ONLY if screen is ON AND app is NOT in foreground
            if (isScreenOn && !isInForeground) {
                speakBreakReminder(type)
            }
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Error showing break reminder", e)
        }
    }

    private fun showBreakNotification(type: String) {
        try {
            val notificationIntent = Intent(this, MainActivity::class.java)
            val pendingIntent = PendingIntent.getActivity(
                this,
                0,
                notificationIntent,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                else
                    PendingIntent.FLAG_UPDATE_CURRENT
            )

            val title = when (type) {
                "distance" -> "Distance check"
                "break" -> "Time for an eye break"
                "look_around" -> "20-20-20 rule"
                "rest" -> "Time for a rest"
                "parental_limit" -> "Daily screen-time limit reached"
                else -> "Time for a rest"
            }
            val text = when (type) {
                "distance" ->
                    "You have been using the screen for 30 minutes. Hold the phone at least 35 cm away and blink."
                "break" ->
                    "You have been using the screen for an hour. Look 20 feet away for 20 seconds or start a guided break."
                "look_around" ->
                    "You've been looking at the screen for 20 minutes. Look 20 feet away for 20 seconds."
                "parental_limit" ->
                    "The daily screen-time limit has been reached. A parent or guardian can unlock the device."
                else ->
                    "You've been on screen for a while. Rest your eyes before the next enforced lock."
            }

            val notification = NotificationCompat.Builder(this, BREAK_CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentIntent(pendingIntent)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setVibrate(longArrayOf(0, 500, 200, 500))
                .build()

            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.notify(BREAK_NOTIFICATION_ID, notification)
            
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Error showing break notification", e)
        }
    }

    private fun speakBreakReminder(type: String) {
        try {
            if (tts != null) {
                val prefs = getSharedPreferences("TTSSettings", Context.MODE_PRIVATE)
                val language = prefs.getString("tts_language", "english") ?: "english"
                
                var message = ""
                if (language == "urdu") {
                    message = when (type) {
                        "distance" -> "اسکرین سے کم از کم پینتیس سینٹی میٹر دور رکھیں اور پلکیں جھپکیں۔"
                        "break" -> "آپ ایک گھنٹے سے اسکرین پر ہیں۔ بیس فٹ دور دیکھیں یا آنکھوں کی مشق کریں۔"
                        "look_around" -> "اپنی آنکھیں اسکرین سے ہٹا کر ۲۰ فٹ دور دیکھیں۔"
                        "rest" -> "آپ کافی دیر سے اسکرین پر ہیں۔ براہ کرم اپنی آنکھوں کو آرام دیں۔"
                        "lock" -> "آپ کی اسکرین 5 منٹ کے لیے بند کر دی گئی ہے۔ براہ کرم آرام کریں۔"
                        "parental" -> "آپ کی اسکرین کا وقت ختم ہو گیا ہے۔ والدین سے کھلوائیں۔"
                        else -> "ایک وقفہ لیں!"
                    }
                } else {
                    message = when (type) {
                        "distance" -> "You have been on screen for 30 minutes. Hold the phone at least 35 centimeters away and blink."
                        "break" -> "You have been on screen for an hour. Look 20 feet away for 20 seconds or do a guided eye exercise."
                        "look_around" -> "It has been 20 minutes. Please look around and blink your eyes."
                        "rest" -> "You have been on screen for a while. Please take a rest."
                        "lock" -> "Your screen is locked for 5 minutes. Please rest your eyes."
                        "parental" -> "Your daily screen-time limit has been reached. Ask a parent or guardian to unlock the device."
                        else -> "Time to take a screen break."
                    }
                }
                
                val params = Bundle()
                params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_ALARM)
                params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, "breakReminder_$type")
                
                tts?.speak(message, TextToSpeech.QUEUE_FLUSH, params, "breakReminder_$type")
            }
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Error speaking break reminder", e)
        }
    }

    override fun onDestroy() {
        // Remove the overlay so a stopped service cannot leave a ghost overlay
        // on screen. The persisted rest deadline re-shows it after a restart.
        try {
            screenLockView?.unlockScreen()
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Failed to remove rest overlay on destroy", e)
        }

        super.onDestroy()
        breakCheckScheduled = false
        mainHandler.removeCallbacks(breakCheckRunnable)
        mainHandler.removeCallbacks(remotePollRunnable)
        screenStateReceiver?.let {
            try {
                unregisterReceiver(it)
            } catch (_: Exception) {
            }
            screenStateReceiver = null
        }
        syncTimer?.cancel()
        syncTimer = null
        remoteExecutor.shutdownNow()

        // Release wake lock
        wakeLock?.let {
            if (it.isHeld) {
                it.release()
                Log.d("ScreenTimeService", "WakeLock released")
            }
        }
        wakeLock = null

        // Shutdown TTS
        tts?.stop()
        tts?.shutdown()
        tts = null

        // Mark service as stopped in SharedPreferences
        try {
            val prefs = getSharedPreferences("ScreenTimeTracker", Context.MODE_PRIVATE)
            if (prefs.getBoolean(KEY_ENFORCED_BREAK_ARMED, false)) {
                // Let the alarm resurrect the service after a task-kill.
                scheduleRestart(5_000L)
            } else {
                cancelNextCheck()
            }
            prefs.edit().putBoolean("isServiceActive", false).apply()
        } catch (e: Exception) {
            Log.e("ScreenTimeService", "Failed to update service status on destroy", e)
        }

        Log.d("ScreenTimeService", "Service destroyed")
    }
}
