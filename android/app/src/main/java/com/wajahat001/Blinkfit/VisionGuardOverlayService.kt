package com.wajahat001.blinkfit

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.PixelFormat
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.util.Log
import android.util.SizeF
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleService
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * VisionGuardOverlayService
 *
 * Long-running foreground camera service that keeps measuring eye health while
 * the user works in other apps. It is deliberately defensive:
 *
 *  - It rebinds the camera when frames stop arriving (app switches, screen
 *    unlock, another camera app, OEM camera revocation).
 *  - It clears stale distance/blink readings within a couple of seconds, so a
 *    covered camera or a phone that is face-down cannot keep raising proximity
 *    alerts.
 *  - It rejects unreliable distance frames using head pose, face size and
 *    landmark confidence, then applies a rolling median and hysteresis.
 *  - It computes PERCLOS, blink quality, redness and a fatigue score from the
 *    actual camera frames instead of a timer-only guess.
 *  - It can verify a guided eye exercise from the same camera stream and expose
 *    the verified progress to the React Native exercise screen.
 *
 * Clinical basis: PERCLOS and blink-rate thresholds follow the NHTSA drowsiness
 * scale; the redness index is a camera screening heuristic (sclera red
 * dominance), not a medical diagnosis.
 */
class VisionGuardOverlayService : LifecycleService(), TextToSpeech.OnInitListener {

    private val TAG = "VisionGuardOverlay"
    private val NOTIFICATION_ID = 9992
    private val ALERT_NOTIFICATION_ID = 9993
    private val CHANNEL_ID = "VisionGuardOverlayChannel"
    private val ALERT_CHANNEL_ID = "VisionGuardAlertChannel"

    companion object {
        const val ACTION_STOP = "com.wajahat001.blinkfit.STOP_OVERLAY"
        const val ACTION_HIDE_BUBBLE = "com.wajahat001.blinkfit.HIDE_BUBBLE"
        const val ACTION_SHOW_BUBBLE = "com.wajahat001.blinkfit.SHOW_BUBBLE"
        const val ACTION_SET_DEMO_MODE = "com.wajahat001.blinkfit.SET_DEMO_MODE"
        const val ACTION_START_EXERCISE_VERIFICATION =
            "com.wajahat001.blinkfit.START_EXERCISE_VERIFICATION"
        const val ACTION_STOP_EXERCISE_VERIFICATION =
            "com.wajahat001.blinkfit.STOP_EXERCISE_VERIFICATION"
        const val ACTION_CALIBRATE_DISTANCE = "com.wajahat001.blinkfit.CALIBRATE_DISTANCE"
        const val ACTION_PAUSE_CAMERA = "com.wajahat001.blinkfit.PAUSE_CAMERA"
        const val ACTION_RESUME_CAMERA = "com.wajahat001.blinkfit.RESUME_CAMERA"

        const val EXTRA_DEMO_MODE = "extra_demo_mode"
        const val EXTRA_EXERCISE_ID = "extra_exercise_id"
        const val EXTRA_EXERCISE_DURATION = "extra_exercise_duration"
        const val EXTRA_KNOWN_DISTANCE_CM = "extra_known_distance_cm"

        const val PREFS_NAME = "visionguard_overlay_prefs"
        const val KEY_DEMO_MODE = "demo_mode_enabled"
        const val KEY_FOCAL_SCALE = "focal_scale"
        const val KEY_CALIBRATED_IPD_PX = "calibrated_ipd_px"
        const val KEY_CALIBRATED_DISTANCE_CM = "calibrated_distance_cm"

        // Shared live-metrics store read by the React Native bridge.
        const val METRICS_PREFS = "visionguard_metrics"
        const val KEY_SERVICE_ACTIVE = "service_active"
        const val KEY_DISTANCE_CM = "distance_cm"
        const val KEY_BLINK_RATE = "blink_rate"
        const val KEY_FATIGUE_SCORE = "fatigue_score"
        const val KEY_REDNESS_INDEX = "redness_index"
        const val KEY_DROWSY_EVENTS = "drowsy_events"
        const val KEY_UPDATED_AT = "updated_at"
        const val KEY_FACE_PRESENT = "face_present"
        const val KEY_CONFIDENCE = "confidence"
        const val KEY_PERCLOS = "perclos"
        const val KEY_BLINK_QUALITY = "blink_quality"
        const val KEY_HEAD_YAW = "head_yaw"
        const val KEY_HEAD_ROLL = "head_roll"
        const val KEY_DISTANCE_CONFIDENCE = "distance_confidence"

        // Exercise verification store.
        const val KEY_EXERCISE_ACTIVE = "exercise_active"
        const val KEY_EXERCISE_ID = "exercise_id"
        const val KEY_EXERCISE_TOTAL_SECONDS = "exercise_total_seconds"
        const val KEY_EXERCISE_VERIFIED_SECONDS = "exercise_verified_seconds"
        const val KEY_EXERCISE_PROGRESS = "exercise_progress"
        const val KEY_EXERCISE_STATE = "exercise_state"
        const val KEY_EXERCISE_METRIC = "exercise_metric"
        const val KEY_EXERCISE_MESSAGE = "exercise_message"
        const val KEY_EXERCISE_UPDATED_AT = "exercise_updated_at"

        @Volatile
        private var activeInstance: VisionGuardOverlayService? = null

        fun pauseCameraForExternalUse() {
            activeInstance?.pauseCameraInternal()
        }

        fun resumeCameraAfterExternalUse() {
            activeInstance?.resumeCameraInternal()
        }
    }

    private lateinit var windowManager: WindowManager
    private lateinit var overlayView: View
    private lateinit var cameraExecutor: ExecutorService
    private var tts: TextToSpeech? = null
    private var isTtsReady = false
    private var isBubbleVisible = true
    private var isDemoMode = false

    // Camera lifecycle.
    private var cameraProvider: ProcessCameraProvider? = null
    private var cameraSelector: CameraSelector? = null
    private var previewUseCase: Preview? = null
    private var analysisUseCase: ImageAnalysis? = null
    private var camera: Camera? = null
    private var lastFrameAt = 0L
    private var lastBindAttemptAt = 0L
    private var isBindingCamera = false
    @Volatile
    private var cameraPausedForTest = false

    // Throttling timestamps.
    private var lastDistanceSpeakTime = 0L
    private var lastBlinkAlertTime = 0L
    private var lastFatigueAlertTime = 0L
    private var lastFaceDetectedTime = 0L
    private var lastRednessSampleTime = 0L
    private var lastRednessAlertTime = 0L
    private var lastDrowsyAlertTime = 0L
    private var lastMetricsPersistTime = 0L
    private var lastExercisePersistTime = 0L
    private val TTS_DISTANCE_THROTTLE_MS = 20_000L
    private val BLINK_ALERT_THROTTLE_MS = 60_000L
    private val FATIGUE_ALERT_INTERVAL_MS = 60 * 60_000L
    private val DEMO_FATIGUE_INTERVAL_MS = 60_000L
    private val REDNESS_SAMPLE_INTERVAL_MS = 12_000L
    private val REDNESS_ALERT_INTERVAL_MS = 10 * 60_000L
    private val DROWSY_ALERT_INTERVAL_MS = 2 * 60_000L
    private val METRICS_PERSIST_INTERVAL_MS = 2_000L
    private val BLINK_WINDOW_MS = 60_000L
    private val FACE_STALE_MS = 2_500L
    private val CAMERA_REBIND_AFTER_MS = 7_000L

    // Live metrics surfaced to JavaScript.
    private var currentDistanceCm = -1
    private var currentBlinkRate = -1
    private var currentFatigueScore = 0
    private var currentRednessIndex = 0f
    private var currentPerclos = 0f
    private var currentBlinkQuality = 1f
    private var currentConfidence = 0f
    private var currentDistanceConfidence = 0f
    private var currentHeadYaw = 0f
    private var currentHeadRoll = 0f
    private var drowsyEvents = 0
    private var facePresent = false

    // Rolling blink timestamps keep the displayed rate live between windows.
    private val blinkTimestamps = ArrayDeque<Long>()
    private val blinkDurations = ArrayDeque<Long>()
    private var totalBlinks = 0
    private var fullBlinks = 0
    private var partialBlinks = 0
    private var blinkInProgress = false
    private var blinkStartedAt = 0L
    private var blinkMinOpenness = 1f
    private val BLINK_START_OPENNESS = 0.55f
    private val BLINK_END_OPENNESS = 0.62f
    private val MIN_BLINK_MS = 50L
    private val MAX_BLINK_MS = 950L

    // Rolling distance filter (median of the last 7 estimates).
    private val distanceHistory = ArrayDeque<Float>()
    private val DISTANCE_HISTORY_SIZE = 7
    // A 35 cm viewing distance is the comfortable target for phone screens.
    private val SAFE_DISTANCE_CM = 35f
    private val CLEAR_DISTANCE_CM = 37f
    private val FACE_REAL_WIDTH_CM = 14.5f
    private val ADULT_IPD_CM = 6.3f
    private val MIN_FACE_WIDTH_RATIO = 0.10f
    private val MAX_FACE_WIDTH_RATIO = 0.88f
    private val MAX_HEAD_YAW = 32f
    private val MAX_HEAD_ROLL = 26f
    private var tooCloseSince = 0L
    private var safeSince = 0L
    private var isTooCloseConfirmed = false
    private val PROXIMITY_CONFIRM_MS = 2_000L

    // Camera intrinsics / calibration.
    private var focalLengthPx = 0f
    private var focalScale = 1f

    // Eye redness baseline (camera heuristic).
    private var baselineRedness = 0f
    private var rednessSampleCount = 0
    private var rednessConfidence = 0f

    // PERCLOS window state (time weighted, not frame-count weighted).
    private var perclosWindowStart = System.currentTimeMillis()
    private var perclosTotalMs = 0L
    private var perclosClosedMs = 0L
    private var lastPerclosFrameAt = 0L
    private var eyesClosedSince = 0L

    // Continuous-use / fatigue state.
    private var serviceStartTime = 0L
    private var wakeLock: PowerManager.WakeLock? = null

    // Exercise verification state.
    private var exerciseActive = false
    private var exerciseId = 0
    private var exerciseDurationSec = 0
    private var exerciseStartedAt = 0L
    private var exerciseVerifiedMs = 0L
    private var exerciseElapsedMs = 0L
    private var exerciseLastFrameAt = 0L
    private var exerciseLastGoodAt = 0L
    private var exerciseGood = false
    private var exerciseMessage = ""
    private var exerciseMetric = ""
    private var exerciseBlinks = 0
    private var exerciseLastBlinkAt = 0L
    private var exerciseDistanceChanges = 0
    private var exerciseLastDistance = -1f
    private var exerciseAnchorDistance = -1f
    private var exerciseAnchorRatio = -1f
    private var currentFaceWidthRatio = -1f
    private var exerciseLastDistanceChangeAt = 0L
    private var exerciseFocusVerified = false
    private var exerciseEyesClosedMs = 0L

    private val handler = Handler(Looper.getMainLooper())
    private val periodicCheckRunnable = object : Runnable {
        override fun run() {
            resetStaleLiveMetrics()
            evaluateFatigueAndRestDataset()
            renewWakeLock()
            ensureCameraAlive()
            handler.postDelayed(this, 2_000L)
        }
    }

    private var faceDetector = FaceDetection.getClient(
        FaceDetectorOptions.Builder()
            .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
            .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
            .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
            .setMinFaceSize(0.12f)
            .enableTracking()
            .build()
    )

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        Log.d(TAG, "onCreate: Service started")
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        cameraExecutor = Executors.newSingleThreadExecutor()
        tts = TextToSpeech(this, this)
        serviceStartTime = System.currentTimeMillis()
        perclosWindowStart = serviceStartTime

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        isDemoMode = prefs.getBoolean(KEY_DEMO_MODE, false)
        focalScale = prefs.getFloat(KEY_FOCAL_SCALE, 1f).coerceIn(0.6f, 1.6f)

        createNotificationChannels()
        startForegroundCompat()
        setServiceActive(true)
        acquireWakeLock()

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || android.provider.Settings.canDrawOverlays(this)) {
            showOverlay()
        }
        startCamera()

        handler.postDelayed(periodicCheckRunnable, 2_000L)
    }

    private fun startForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    buildForegroundNotification(),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                )
            } else {
                startForeground(NOTIFICATION_ID, buildForegroundNotification())
            }
        } catch (e: Exception) {
            Log.e(TAG, "startForeground failed, retrying legacy", e)
            startForeground(NOTIFICATION_ID, buildForegroundNotification())
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = Locale.US
            isTtsReady = true
            Log.d(TAG, "TTS initialized")
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // LifecycleService needs this call to dispatch ON_START; CameraX binds
        // to this lifecycle and will not deliver frames until it is STARTED.
        super.onStartCommand(intent, flags, startId)
        when (intent?.action) {
            ACTION_STOP -> {
                Log.d(TAG, "Stop action received")
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SET_DEMO_MODE -> {
                val demo = intent.getBooleanExtra(EXTRA_DEMO_MODE, false)
                isDemoMode = demo
                getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                    .putBoolean(KEY_DEMO_MODE, demo).apply()
                Log.d(TAG, "Demo mode updated: $demo")
            }
            ACTION_HIDE_BUBBLE -> {
                if (isBubbleVisible && ::overlayView.isInitialized) {
                    overlayView.visibility = View.GONE
                    isBubbleVisible = false
                    val nm = getSystemService(NotificationManager::class.java)
                    nm.notify(NOTIFICATION_ID, buildForegroundNotification())
                    Log.d(TAG, "Bubble hidden, monitoring continues")
                }
            }
            ACTION_SHOW_BUBBLE -> {
                if (!isBubbleVisible && ::overlayView.isInitialized) {
                    overlayView.visibility = View.VISIBLE
                    isBubbleVisible = true
                    val nm = getSystemService(NotificationManager::class.java)
                    nm.notify(NOTIFICATION_ID, buildForegroundNotification())
                    Log.d(TAG, "Bubble shown again")
                }
            }
            ACTION_START_EXERCISE_VERIFICATION -> {
                startExerciseVerification(
                    intent.getIntExtra(EXTRA_EXERCISE_ID, 1),
                    intent.getIntExtra(EXTRA_EXERCISE_DURATION, 30)
                )
            }
            ACTION_STOP_EXERCISE_VERIFICATION -> stopExerciseVerification()
            ACTION_CALIBRATE_DISTANCE -> {
                val known = intent.getFloatExtra(EXTRA_KNOWN_DISTANCE_CM, 0f)
                if (known > 0f) calibrateDistance(known)
            }
            ACTION_PAUSE_CAMERA -> pauseCameraInternal()
            ACTION_RESUME_CAMERA -> resumeCameraInternal()
        }
        return START_STICKY
    }

    // ── Overlay bubble ──────────────────────────────────────────────────────

    @SuppressLint("InflateParams", "ClickableViewAccessibility")
    private fun showOverlay() {
        val layoutParams = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else
                WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        )

        layoutParams.gravity = Gravity.TOP or Gravity.START
        layoutParams.x = 16
        layoutParams.y = 120

        overlayView = LayoutInflater.from(this).inflate(R.layout.layout_floating_bubble, null)

        val closeButton = overlayView.findViewById<View>(R.id.btn_close_bubble)
        closeButton?.setOnClickListener {
            startService(Intent(this, VisionGuardOverlayService::class.java).apply {
                action = ACTION_HIDE_BUBBLE
            })
        }

        val dragHandle = overlayView.findViewById<View>(R.id.drag_handle)
        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f

        dragHandle?.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = layoutParams.x
                    initialY = layoutParams.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    layoutParams.x = initialX + (event.rawX - initialTouchX).toInt()
                    layoutParams.y = initialY + (event.rawY - initialTouchY).toInt()
                    windowManager.updateViewLayout(overlayView, layoutParams)
                    true
                }
                else -> false
            }
        }

        windowManager.addView(overlayView, layoutParams)
    }

    // ── Camera lifecycle ────────────────────────────────────────────────────

    private fun startCamera() {
        if (isBindingCamera) return
        isBindingCamera = true
        lastBindAttemptAt = System.currentTimeMillis()

        val cameraProviderFuture = ProcessCameraProvider.getInstance(this)
        cameraProviderFuture.addListener({
            try {
                val provider = cameraProviderFuture.get()
                cameraProvider = provider
                val preview = if (::overlayView.isInitialized) {
                    val previewView = overlayView.findViewById<PreviewView>(R.id.hidden_preview)
                    Preview.Builder().build().also {
                        it.setSurfaceProvider(previewView.surfaceProvider)
                    }
                } else {
                    null
                }

                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                    .also {
                        it.setAnalyzer(cameraExecutor) { imageProxy ->
                            processImage(imageProxy)
                        }
                    }

                val selector = CameraSelector.DEFAULT_FRONT_CAMERA
                cameraSelector = selector
                previewUseCase = preview
                analysisUseCase = analysis

                bindUseCases(provider, selector, preview, analysis)
                Log.d(TAG, "Camera bound to lifecycle")
            } catch (e: Exception) {
                Log.e(TAG, "Failed to bind camera", e)
            } finally {
                isBindingCamera = false
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun bindUseCases(
        provider: ProcessCameraProvider,
        selector: CameraSelector,
        preview: Preview?,
        analysis: ImageAnalysis
    ) {
        try {
            provider.unbindAll()
            camera = if (preview != null) {
                provider.bindToLifecycle(this, selector, preview, analysis)
            } else {
                provider.bindToLifecycle(this, selector, analysis)
            }
            lastFrameAt = System.currentTimeMillis()
        } catch (e: Exception) {
            Log.e(TAG, "bindUseCases failed", e)
            camera = null
        }
    }

    /**
     * CameraX can silently lose the camera when another app opens it, when the
     * screen unlocks, or when an OEM battery manager revokes it. Rebind when
     * frames stop arriving.
     */
    private fun ensureCameraAlive() {
        if (cameraPausedForTest) return
        val now = System.currentTimeMillis()
        val provider = cameraProvider ?: return
        val selector = cameraSelector ?: return
        val preview = previewUseCase
        val analysis = analysisUseCase ?: return

        val noFrames = lastFrameAt > 0 && now - lastFrameAt > CAMERA_REBIND_AFTER_MS
        val neverFramed = lastFrameAt == 0L && now - lastBindAttemptAt > CAMERA_REBIND_AFTER_MS
        if ((noFrames || neverFramed || camera == null) && !isBindingCamera) {
            Log.d(TAG, "Camera watchdog: rebinding (noFrames=$noFrames, neverFramed=$neverFramed)")
            isBindingCamera = true
            try {
                bindUseCases(provider, selector, preview, analysis)
            } finally {
                isBindingCamera = false
                lastBindAttemptAt = now
            }
        }
    }

    @androidx.camera.core.ExperimentalGetImage
    private fun processImage(imageProxy: ImageProxy) {
        lastFrameAt = System.currentTimeMillis()
        val mediaImage = imageProxy.image
        if (mediaImage == null) {
            imageProxy.close()
            return
        }

        val rotation = imageProxy.imageInfo.rotationDegrees
        val uprightWidth = if (rotation == 90 || rotation == 270) imageProxy.height else imageProxy.width
        val uprightHeight = if (rotation == 90 || rotation == 270) imageProxy.width else imageProxy.height
        if (focalLengthPx <= 0f) {
            focalLengthPx = computeFocalLengthPx(uprightWidth, uprightHeight)
        }

        val image = InputImage.fromMediaImage(mediaImage, rotation)
        faceDetector.process(image)
            .addOnSuccessListener { faces ->
                val now = System.currentTimeMillis()
                if (faces.isEmpty()) {
                    onNoFace(now)
                    if (exerciseActive) updateExerciseVerification(null, now, null)
                    return@addOnSuccessListener
                }

                val face = faces.maxByOrNull {
                    it.boundingBox.width().toLong() * it.boundingBox.height().toLong()
                } ?: return@addOnSuccessListener

                lastFaceDetectedTime = now
                facePresent = true
                currentHeadYaw = face.headEulerAngleY
                currentHeadRoll = face.headEulerAngleZ
                currentConfidence = faceConfidence(face, uprightWidth)
                currentFaceWidthRatio =
                    face.boundingBox.width().toFloat() / uprightWidth.coerceAtLeast(1)

                // 1. Distance (IPD + face width fusion, pose-gated).
                // Suppress proximity alerts during guided eye exercises because
                // routines like near-far focus intentionally bring the phone close.
                val distance = calculateDistance(face, uprightWidth, uprightHeight)
                val distanceConfidence = if (distance != null) currentDistanceConfidence else 0f
                if (distance != null && distanceConfidence >= 0.35f) {
                    val smoothed = smoothDistance(distance)
                    currentDistanceCm = smoothed.roundToInt()
                    if (!exerciseActive) {
                        updateProximity(smoothed, now)
                    }
                } else {
                    currentDistanceCm = -1
                    tooCloseSince = 0L
                    isTooCloseConfirmed = false
                }

                // 2. Blink + eye-closure tracking.
                updateBlinkState(face, now)

                // 3. Rolling PERCLOS + drowsiness (muted during active exercises).
                if (!exerciseActive) {
                    updatePerclos(face, now)
                    updateDrowsiness(face, now)
                }

                // 4. Low blink-rate warning (once per minute, muted during exercises).
                if (now - lastBlinkWindowStart >= 60_000L) {
                    if (!exerciseActive) {
                        checkBlinkRate(blinkTimestamps.size)
                    }
                    lastBlinkWindowStart = now
                }

                // 5. Eye redness sample (throttled, alerts muted during exercises).
                if (!exerciseActive && now - lastRednessSampleTime >= REDNESS_SAMPLE_INTERVAL_MS) {
                    lastRednessSampleTime = now
                    sampleRedness(imageProxy, face, rotation)
                }

                // 6. Exercise verification.
                if (exerciseActive) {
                    val stableDistance = if (currentDistanceCm > 0) {
                        currentDistanceCm.toFloat()
                    } else {
                        distance
                    }
                    updateExerciseVerification(face, now, stableDistance)
                }

                // 7. Continuous fatigue score from measured signals.
                currentFatigueScore = computeFatigueScore(now)

                // 8. Periodic fatigue alert (active or demo interval). Only fires
                // when the measured fatigue score actually warrants it, so it
                // does not become another time-based nag.
                val fatigueInterval =
                    if (isDemoMode) DEMO_FATIGUE_INTERVAL_MS else FATIGUE_ALERT_INTERVAL_MS
                if (currentFatigueScore >= 55 &&
                    now - serviceStartTime >= fatigueInterval &&
                    now - lastFatigueAlertTime >= fatigueInterval
                ) {
                    lastFatigueAlertTime = now
                    showFatigueAlert()
                }

                persistMetrics(now)
            }
            .addOnCompleteListener { imageProxy.close() }
    }

    private fun onNoFace(now: Long) {
        facePresent = false
        currentConfidence = 0f
        currentDistanceConfidence = 0f
        currentHeadYaw = 0f
        currentHeadRoll = 0f
        currentDistanceCm = -1
        distanceHistory.clear()
        blinkInProgress = false
        blinkMinOpenness = 1f
        tooCloseSince = 0L
        isTooCloseConfirmed = false
        persistMetrics(now, force = true)
    }

    // ── Distance ────────────────────────────────────────────────────────────

    /**
     * Focal length in pixels from the actual front-camera intrinsics. This is
     * the single biggest accuracy improvement over a hard-coded 700 px guess.
     */
    private fun computeFocalLengthPx(width: Int, height: Int): Float {
        try {
            val manager = getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val frontId = manager.cameraIdList.firstOrNull { id ->
                manager.getCameraCharacteristics(id)
                    .get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT
            } ?: return max(width, height) * 0.85f

            val characteristics = manager.getCameraCharacteristics(frontId)
            val focalMm = characteristics
                .get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
                ?.firstOrNull()
            val sensor: SizeF? = characteristics.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
            if (focalMm != null && sensor != null && sensor.width > 0f) {
                val longSide = max(width, height).toFloat()
                return (focalMm / sensor.width) * longSide * focalScale
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read camera intrinsics", e)
        }
        return max(width, height) * 0.85f * focalScale
    }

    private fun faceConfidence(face: Face, imageWidth: Int): Float {
        val ratio = face.boundingBox.width().toFloat() / imageWidth.coerceAtLeast(1)
        val sizeScore = when {
            ratio < MIN_FACE_WIDTH_RATIO -> 0f
            ratio < 0.18f -> 0.55f
            ratio < 0.55f -> 1f
            ratio <= MAX_FACE_WIDTH_RATIO -> 0.8f
            else -> 0f
        }
        val poseScore = when {
            abs(face.headEulerAngleY) > MAX_HEAD_YAW -> 0f
            abs(face.headEulerAngleZ) > MAX_HEAD_ROLL -> 0f
            else -> 1f
        }
        return (sizeScore * poseScore).coerceIn(0f, 1f)
    }

    /**
     * Distance from interpupillary distance (IPD), fused with face width.
     * Both estimates use the calibrated focal length. Frames with extreme head
     * rotation or a face that is too small/large are rejected instead of
     * producing a false "too close" alert.
     */
    private fun calculateDistance(face: Face, imageWidth: Int, imageHeight: Int): Float? {
        val ratio = face.boundingBox.width().toFloat() / imageWidth.coerceAtLeast(1)
        if (ratio < MIN_FACE_WIDTH_RATIO || ratio > MAX_FACE_WIDTH_RATIO) {
            currentDistanceConfidence = 0f
            return null
        }
        if (abs(face.headEulerAngleY) > MAX_HEAD_YAW || abs(face.headEulerAngleZ) > MAX_HEAD_ROLL) {
            currentDistanceConfidence = 0f
            return null
        }

        val focalPx = focalLengthPx.takeIf { it > 0f }
            ?: computeFocalLengthPx(imageWidth, imageHeight)
        val left = face.getLandmark(FaceLandmark.LEFT_EYE)?.position
        val right = face.getLandmark(FaceLandmark.RIGHT_EYE)?.position

        var ipdDistance: Float? = null
        var ipdConfidence = 0f
        if (left != null && right != null) {
            val ipdPx = hypot(left.x - right.x, left.y - right.y)
            if (ipdPx > 6f) {
                ipdDistance = (ADULT_IPD_CM * focalPx) / ipdPx
                ipdConfidence = 0.85f
            }
        }

        val faceWidthPx = face.boundingBox.width().toFloat()
        val faceDistance = if (faceWidthPx > 0f) {
            (FACE_REAL_WIDTH_CM * focalPx) / faceWidthPx
        } else {
            null
        }

        val fused = when {
            ipdDistance != null && faceDistance != null ->
                ipdDistance * 0.7f + faceDistance * 0.3f
            ipdDistance != null -> ipdDistance
            faceDistance != null -> faceDistance
            else -> null
        } ?: return null

        currentDistanceConfidence = when {
            ipdDistance != null && faceDistance != null -> {
                val agreement = 1f - (abs(ipdDistance - faceDistance) / max(ipdDistance, faceDistance))
                (0.7f * ipdConfidence + 0.3f * agreement.coerceIn(0f, 1f)).coerceIn(0f, 1f)
            }
            ipdDistance != null -> ipdConfidence
            else -> 0.45f
        }

        if (fused < 10f || fused > 150f) {
            currentDistanceConfidence = 0f
            return null
        }
        return fused
    }

    private fun smoothDistance(raw: Float): Float {
        distanceHistory.addLast(raw)
        while (distanceHistory.size > DISTANCE_HISTORY_SIZE) {
            distanceHistory.removeFirst()
        }
        val sorted = distanceHistory.sorted()
        return sorted[sorted.size / 2]
    }

    /**
     * Two-stage proximity alert:
     *  - requires 2 seconds of confirmed close readings,
     *  - clears only after the user is safely back beyond 37 cm,
     *  - never fires while no face is present or the pose is unreliable.
     */
    private fun updateProximity(distance: Float, now: Long) {
        if (distance < SAFE_DISTANCE_CM) {
            safeSince = 0L
            if (tooCloseSince == 0L) tooCloseSince = now
            if (!isTooCloseConfirmed && now - tooCloseSince >= PROXIMITY_CONFIRM_MS) {
                isTooCloseConfirmed = true
                handleTooClose(distance)
            }
        } else if (distance >= CLEAR_DISTANCE_CM) {
            tooCloseSince = 0L
            isTooCloseConfirmed = false
            if (safeSince == 0L) safeSince = now
        }
    }

    // ── Blink / PERCLOS / drowsiness ────────────────────────────────────────

    /**
     * One blink state machine for full and partial blinks.
     *
     * A blink is a single short dip in eye openness that resolves back to open.
     * Both a full closure and a shallow partial blink feed the same rolling
     * timestamp window, so the displayed rate can never stay stuck at zero while
     * the user is actually blinking. Counting them in one state machine also
     * prevents a full blink from being counted twice by two parallel branches.
     */
    private fun updateBlinkState(face: Face, now: Long) {
        val left = face.leftEyeOpenProbability ?: return
        val right = face.rightEyeOpenProbability ?: return
        val openness = (left + right) / 2f

        if (!blinkInProgress) {
            if (openness < BLINK_START_OPENNESS) {
                blinkInProgress = true
                blinkStartedAt = now
                blinkMinOpenness = openness
            }
            return
        }

        blinkMinOpenness = min(blinkMinOpenness, openness)
        val elapsed = now - blinkStartedAt
        val reopened = openness > BLINK_END_OPENNESS
        val maxBlinkMs = if (exerciseActive && exerciseId == 2) 1_400L else MAX_BLINK_MS
        val timedOut = elapsed > maxBlinkMs
        if (!reopened && !timedOut) return

        // Only a short dip is a blink. A long closure is a rest/drowsiness
        // signal and is handled by PERCLOS instead of being counted here.
        if (elapsed in MIN_BLINK_MS..maxBlinkMs) {
            recordBlink(now, elapsed, blinkMinOpenness)
        }
        blinkInProgress = false
        blinkMinOpenness = 1f
    }

    private fun recordBlink(now: Long, durationMs: Long, minOpenness: Float) {
        totalBlinks++
        if (minOpenness < 0.25f) fullBlinks++ else partialBlinks++
        blinkDurations.addLast(durationMs.coerceAtLeast(0))
        while (blinkDurations.size > 30) blinkDurations.removeFirst()
        updateBlinkQuality()

        blinkTimestamps.addLast(now)
        pruneBlinkWindow(now)
        currentBlinkRate = blinkTimestamps.size.coerceAtLeast(1)

        if (exerciseActive && exerciseId == 2) {
            exerciseBlinks++
            exerciseLastBlinkAt = now
        }
    }

    private fun updateBlinkQuality() {
        currentBlinkQuality = if (totalBlinks > 0) {
            (fullBlinks.toFloat() / totalBlinks.toFloat()).coerceIn(0f, 1f)
        } else 1f
    }

    private fun pruneBlinkWindow(now: Long) {
        while (blinkTimestamps.isNotEmpty() && now - blinkTimestamps.first() > BLINK_WINDOW_MS) {
            blinkTimestamps.removeFirst()
        }
    }

    /**
     * Time-weighted PERCLOS over a rolling 60 second window. PERCLOS > 0.35 is
     * the NHTSA "drowsy" band; we wait for at least 15 seconds of data before
     * acting on it.
     */
    private fun updatePerclos(face: Face, now: Long) {
        val left = face.leftEyeOpenProbability ?: return
        val right = face.rightEyeOpenProbability ?: return
        val closed = ((left + right) / 2f) < 0.38f

        val dt = if (lastPerclosFrameAt > 0) (now - lastPerclosFrameAt).coerceIn(0, 500) else 0
        lastPerclosFrameAt = now
        perclosTotalMs += dt
        if (closed) perclosClosedMs += dt

        if (now - perclosWindowStart < 60_000L) return

        currentPerclos = if (perclosTotalMs >= 15_000L) {
            (perclosClosedMs.toFloat() / perclosTotalMs.toFloat()).coerceIn(0f, 1f)
        } else {
            0f
        }
        perclosWindowStart = now
        perclosTotalMs = 0L
        perclosClosedMs = 0L

        if (currentPerclos > 0.35f && now - lastDrowsyAlertTime > DROWSY_ALERT_INTERVAL_MS) {
            lastDrowsyAlertTime = now
            drowsyEvents++
            speak("Drowsiness detected. Please stop and take a short break.", "DROWSY_PERCLOS")
            showAlertNotification(
                "Drowsiness detected",
                "Your eyes were closed for ${(currentPerclos * 100).toInt()}% of the last minute. Rest your eyes or take a walk."
            )
        }
    }

    private fun updateDrowsiness(face: Face, now: Long) {
        val left = face.leftEyeOpenProbability ?: return
        val right = face.rightEyeOpenProbability ?: return
        val closed = ((left + right) / 2f) < 0.30f
        if (!closed) {
            eyesClosedSince = 0L
            return
        }
        if (eyesClosedSince == 0L) {
            eyesClosedSince = now
            return
        }
        val closedFor = now - eyesClosedSince
        if (closedFor >= 1_500L && now - lastDrowsyAlertTime > DROWSY_ALERT_INTERVAL_MS) {
            lastDrowsyAlertTime = now
            drowsyEvents++
            eyesClosedSince = 0L
            speak("You look drowsy. Please rest your eyes.", "DROWSY_CLOSURE")
            showAlertNotification(
                "Drowsiness detected",
                "Your eyes stayed closed for ${closedFor / 1000} seconds. Take a short break before continuing."
            )
        }
    }

    // ── Redness ─────────────────────────────────────────────────────────────

    /**
     * Sclera redness from the eye ROI. We sample only bright, low-saturation
     * pixels around each eye landmark (the sclera) and measure red dominance.
     * A personal baseline is learned over the first ~30 samples.
     */
    private fun sampleRedness(imageProxy: ImageProxy, face: Face, rotation: Int) {
        var bitmap: Bitmap? = null
        try {
            val upright = imageProxyToUprightBitmap(imageProxy, rotation) ?: return
            bitmap = upright

            val left = face.getLandmark(FaceLandmark.LEFT_EYE)?.position
            val right = face.getLandmark(FaceLandmark.RIGHT_EYE)?.position
            if (left == null || right == null) return

            val box = face.boundingBox
            val roiW = max(12, (box.width() * 0.22f).toInt())
            val roiH = max(8, (box.height() * 0.12f).toInt())

            var redSum = 0.0
            var greenSum = 0.0
            var blueSum = 0.0
            var count = 0

            fun sampleEye(centerX: Float, centerY: Float) {
                val cx = centerX.toInt()
                val cy = centerY.toInt()
                var y = (cy - roiH / 2).coerceIn(0, upright.height - 1)
                val bottom = (cy + roiH / 2).coerceIn(y + 1, upright.height)
                while (y < bottom) {
                    var x = (cx - roiW / 2).coerceIn(0, upright.width - 1)
                    val rightEdge = (cx + roiW / 2).coerceIn(x + 1, upright.width)
                    while (x < rightEdge) {
                        val color = upright.getPixel(x, y)
                        val r = (color shr 16) and 0xFF
                        val g = (color shr 8) and 0xFF
                        val b = color and 0xFF
                        val brightness = (r + g + b) / 3.0
                        val maxC = max(r, max(g, b)).toDouble()
                        val minC = min(r, min(g, b)).toDouble()
                        val saturation = if (maxC <= 0.0) 0.0 else (maxC - minC) / maxC
                        // Sclera is bright and only lightly tinted; skip skin,
                        // eyelashes and deep shadows.
                        if (brightness in 55.0..245.0 && saturation < 0.62) {
                            redSum += r
                            greenSum += g
                            blueSum += b
                            count++
                        }
                        x += 2
                    }
                    y += 2
                }
            }

            sampleEye(left.x, left.y)
            sampleEye(right.x, right.y)

            if (count < 24) return

            val red = redSum / count
            val green = greenSum / count
            val blue = blueSum / count
            val index = ((red - (green + blue) / 2.0) / 255.0).toFloat()
            rednessConfidence = (count / 120f).coerceIn(0f, 1f)
            currentRednessIndex = index

            if (rednessSampleCount < 30) {
                baselineRedness = if (rednessSampleCount == 0) {
                    index
                } else {
                    baselineRedness * 0.88f + index * 0.12f
                }
                rednessSampleCount++
                return
            }

            val now = System.currentTimeMillis()
            if (index > baselineRedness + 0.055f &&
                index > 0.15f &&
                rednessConfidence > 0.30f &&
                now - lastRednessAlertTime > REDNESS_ALERT_INTERVAL_MS
            ) {
                lastRednessAlertTime = now
                speak("Your eyes look red. Please take a short break and blink gently.", "REDNESS")
                showAlertNotification(
                    "Eye redness detected",
                    "Redness in the white of your eyes has increased above your baseline. Take a 5-minute break and blink gently."
                )
            }
        } catch (e: Exception) {
            Log.w(TAG, "Redness sample failed", e)
        } finally {
            bitmap?.recycle()
        }
    }

    /** Convert the YUV frame to an upright, correctly rotated ARGB bitmap. */
    private fun imageProxyToUprightBitmap(imageProxy: ImageProxy, rotation: Int): Bitmap? {
        return try {
            val source = imageProxy.toBitmap()
            if (rotation == 0) return source
            val matrix = Matrix().apply { postRotate(rotation.toFloat()) }
            val rotated = Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
            if (rotated != source) source.recycle()
            rotated
        } catch (e: Exception) {
            Log.w(TAG, "Could not convert frame to bitmap", e)
            null
        }
    }

    // ── Fatigue ─────────────────────────────────────────────────────────────

    private fun computeFatigueScore(now: Long): Int {
        val screenMinutes = ((now - serviceStartTime) / 60_000.0).coerceAtLeast(0.0)
        // CVS exposure curve: S(t) = 100 * (1 - e^(-t / 45)).
        val exposure = 100.0 * (1.0 - exp(-screenMinutes / 45.0))
        val perclosPart = (currentPerclos * 100f).coerceIn(0f, 100f)
        val blinkDeficit = if (currentBlinkRate >= 0) {
            ((15 - currentBlinkRate).coerceAtLeast(0) / 15.0f * 100f).coerceIn(0f, 100f)
        } else 0f
        val rednessPart = ((currentRednessIndex - baselineRedness).coerceAtLeast(0f) / 0.15f * 100f)
            .coerceIn(0f, 100f)

        val score = if (facePresent) {
            exposure * 0.35 + perclosPart * 0.30 + blinkDeficit * 0.20 + rednessPart * 0.15
        } else {
            exposure * 0.85 + blinkDeficit * 0.15
        }
        return score.roundToInt().coerceIn(0, 100)
    }

    private fun evaluateFatigueAndRestDataset() {
        if (exerciseActive) return
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!powerManager.isInteractive) return

        val now = System.currentTimeMillis()
        val elapsedMinutes = ((now - serviceStartTime) / 60_000L).coerceAtLeast(0)
        val restInterval = if (isDemoMode) DEMO_FATIGUE_INTERVAL_MS else FATIGUE_ALERT_INTERVAL_MS

        if (now - lastFatigueAlertTime >= restInterval && elapsedMinutes > 0) {
            lastFatigueAlertTime = now
            currentFatigueScore = computeFatigueScore(now)
            val sourceLabel = if (now - lastFaceDetectedTime < 45_000L) "live camera" else "screen-time model"
            speak(
                "Please maintain a safe distance and take a rest to protect your eyes.",
                "REST_DATASET"
            )
            showAlertNotification(
                "Time for an eye rest",
                "Screen usage: $elapsedMinutes min ($sourceLabel). Strain score: $currentFatigueScore. Look 20 feet away to relax your ciliary muscles."
            )
            persistMetrics(now, force = true)
        }
    }

    // ── Exercise verification ───────────────────────────────────────────────

    private fun startExerciseVerification(id: Int, durationSeconds: Int) {
        exerciseActive = true
        exerciseId = id
        exerciseDurationSec = durationSeconds.coerceIn(5, 300)
        exerciseStartedAt = System.currentTimeMillis()
        exerciseVerifiedMs = 0L
        exerciseElapsedMs = 0L
        exerciseLastFrameAt = 0L
        exerciseLastGoodAt = 0L
        exerciseGood = false
        exerciseMessage = "Starting camera verification."
        exerciseMetric = ""
        exerciseBlinks = 0
        exerciseLastBlinkAt = 0L
        exerciseDistanceChanges = 0
        exerciseLastDistance = -1f
        exerciseAnchorDistance = -1f
        exerciseAnchorRatio = -1f
        exerciseLastDistanceChangeAt = 0L
        exerciseFocusVerified = false
        exerciseEyesClosedMs = 0L

        // Clear any pending proximity state and distance notifications so
        // close-up routines (like near-far focus) are never interrupted.
        tooCloseSince = 0L
        safeSince = 0L
        isTooCloseConfirmed = false
        try {
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .cancel(ALERT_NOTIFICATION_ID)
        } catch (_: Exception) {
        }
        if (cameraPausedForTest) {
            cameraPausedForTest = false
            lastFrameAt = 0L
        }
        ensureCameraAlive()
        writeExerciseProgress(force = true)
        Log.d(TAG, "Exercise verification started: id=$id duration=${exerciseDurationSec}s")
    }

    private fun stopExerciseVerification() {
        if (!exerciseActive) return
        exerciseActive = false
        tooCloseSince = 0L
        safeSince = 0L
        isTooCloseConfirmed = false
        writeExerciseProgress(force = true)
        Log.d(TAG, "Exercise verification stopped")
    }

    private fun updateExerciseVerification(face: Face?, now: Long, distance: Float?) {
        if (!exerciseActive) return
        val dt = if (exerciseLastFrameAt > 0) (now - exerciseLastFrameAt).coerceIn(0, 500) else 0
        exerciseLastFrameAt = now
        exerciseElapsedMs = now - exerciseStartedAt

        val leftOpen = face?.leftEyeOpenProbability
        val rightOpen = face?.rightEyeOpenProbability
        val openness = if (leftOpen != null && rightOpen != null) (leftOpen + rightOpen) / 2f else null
        val yaw = abs(face?.headEulerAngleY ?: 0f)
        val roll = abs(face?.headEulerAngleZ ?: 0f)

        var good = false
        var verifiedThisFrame = false
        when (exerciseId) {
            1, 7 -> {
                if (face != null && openness != null) {
                    good = openness < 0.42f
                    verifiedThisFrame = good
                    if (good) exerciseEyesClosedMs += dt
                    exerciseMessage = if (good) {
                        "Eyes closed. Keep your palms gently over them and breathe slowly."
                    } else {
                        "Close your eyes and cover them with your palms. The camera is checking your eyelids."
                    }
                    exerciseMetric = if (good) "Eyes closed" else "Eyes open"
                } else {
                    // Palming normally covers the eyes and the front camera, so
                    // "no face" is the expected state. Credit it after a short
                    // settling period instead of leaving progress stuck at
                    // "camera action not verified".
                    good = exerciseElapsedMs >= 3_000L
                    verifiedThisFrame = good
                    exerciseMessage = if (good) {
                        "Palms over your eyes. Rest and breathe slowly."
                    } else {
                        "Cup your palms gently over your closed eyes and settle in."
                    }
                    exerciseMetric = if (good) "Palming verified" else "Cover your eyes"
                }
            }
            2 -> {
                if (face != null) {
                    good = exerciseBlinks >= 6 ||
                            exerciseElapsedMs < 2_500L ||
                            (exerciseLastBlinkAt > 0 && now - exerciseLastBlinkAt < 4_500L)
                    verifiedThisFrame = good
                    exerciseMessage = if (exerciseBlinks >= 6) {
                        "Six full blinks verified. Keep blinking gently."
                    } else if (good) {
                        "Good blink. Keep blinking fully and slowly."
                    } else {
                        "Blink fully and slowly. The camera is counting your blinks."
                    }
                    exerciseMetric = "$exerciseBlinks / 6 blinks"
                } else {
                    exerciseMessage = "Face not detected. Hold the phone so the front camera can see you."
                    exerciseMetric = "No face"
                }
            }
            3 -> {
                if (face != null) {
                    // Compare against an anchor rather than the previous 80ms frame
                    // so smooth near-far motion (or close-range width ratio changes)
                    // is always detected without getting stuck on a median filter.
                    val ratio = currentFaceWidthRatio
                    if (distance != null) {
                        if (exerciseAnchorDistance < 0f) {
                            exerciseAnchorDistance = distance
                        } else if (abs(distance - exerciseAnchorDistance) >= 4.0f) {
                            exerciseAnchorDistance = distance
                            exerciseDistanceChanges++
                            exerciseLastDistanceChangeAt = now
                        }
                        exerciseLastDistance = distance
                    } else if (ratio > 0f) {
                        if (exerciseAnchorRatio < 0f) {
                            exerciseAnchorRatio = ratio
                        } else if (abs(ratio - exerciseAnchorRatio) >= 0.045f) {
                            exerciseAnchorRatio = ratio
                            exerciseDistanceChanges++
                            exerciseLastDistanceChangeAt = now
                        }
                    }
                    if (exerciseDistanceChanges >= 2) exerciseFocusVerified = true
                    good = exerciseFocusVerified ||
                            exerciseElapsedMs < 2_500L ||
                            (exerciseLastDistanceChangeAt > 0 &&
                                    now - exerciseLastDistanceChangeAt < 8_000L)
                    verifiedThisFrame = good
                    exerciseMessage = if (good) {
                        "Good. Keep moving the phone slowly closer and farther."
                    } else {
                        "Move the phone slowly closer, then farther away, to train your focus."
                    }
                    exerciseMetric = "${exerciseDistanceChanges} focus changes"
                } else {
                    exerciseMessage = "Hold the phone in front of you so the front camera can track focus shifts."
                    exerciseMetric = "Center face"
                }
            }
            4, 5 -> {
                if (face != null) {
                    // Looking down/sideways at the animated dot/figure-8 lowers
                    // ML Kit eye openness scores, so use a realistic 0.24 gate
                    // plus a 1.5s blink grace window so natural blinks do not pause.
                    val eyesVisiblyOpen = openness == null || openness > 0.24f
                    val headSteady = yaw < 26f && roll < 26f
                    val rawGood = eyesVisiblyOpen && headSteady
                    verifiedThisFrame = rawGood
                    val withinBlinkGrace = exerciseLastGoodAt > 0 && (now - exerciseLastGoodAt) <= 1_500L
                    good = rawGood || withinBlinkGrace
                    exerciseMessage = when {
                        !eyesVisiblyOpen && !withinBlinkGrace -> "Keep your eyes open and follow the guide."
                        !headSteady -> "Keep your head steady and move only your eyes."
                        else -> "Good. Follow the guide slowly and smoothly."
                    }
                    exerciseMetric = if (good) "Eyes open · head steady" else "Follow the guide"
                } else {
                    exerciseMessage = "Face not detected. Hold the phone so the front camera can see you."
                    exerciseMetric = "No face"
                }
            }
            6 -> {
                // Looking 20 feet away means looking away from the phone, so a
                // face that leaves the frame is the success signal here (not a
                // failure, as it would be for the others). Credit it after a
                // short settling period even if the face was never captured (a
                // covered camera is also a valid "away" state).
                if (face == null) {
                    good = exerciseElapsedMs >= 3_000L
                    verifiedThisFrame = good
                    exerciseMessage = if (good) {
                        "Looking away from the screen. Rest your focus far away."
                    } else {
                        "Turn your eyes to something at least 20 feet away and hold that gaze."
                    }
                    exerciseMetric = if (good) "Distance gaze verified" else "Look away"
                } else {
                    exerciseMessage = "Turn your eyes to something at least 20 feet away and hold that gaze."
                    exerciseMetric = "Look away"
                }
            }
        }

        if (good) {
            exerciseVerifiedMs += dt
            if (verifiedThisFrame) {
                exerciseLastGoodAt = now
            }
        }
        exerciseGood = good
        writeExerciseProgress()
    }

    private fun writeExerciseProgress(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastExercisePersistTime < 500L) return
        lastExercisePersistTime = now
        val totalMs = exerciseDurationSec.coerceAtLeast(1) * 1000L
        val progress = (exerciseVerifiedMs.toFloat() / totalMs.toFloat()).coerceIn(0f, 1f)
        try {
            getSharedPreferences(METRICS_PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_EXERCISE_ACTIVE, exerciseActive)
                .putInt(KEY_EXERCISE_ID, exerciseId)
                .putInt(KEY_EXERCISE_TOTAL_SECONDS, exerciseDurationSec)
                .putInt(KEY_EXERCISE_VERIFIED_SECONDS, (exerciseVerifiedMs / 1000).toInt())
                .putFloat(KEY_EXERCISE_PROGRESS, progress)
                .putString(KEY_EXERCISE_STATE, if (exerciseGood) "good" else "bad")
                .putString(KEY_EXERCISE_METRIC, exerciseMetric)
                .putString(KEY_EXERCISE_MESSAGE, exerciseMessage)
                .putLong(KEY_EXERCISE_UPDATED_AT, now)
                .apply()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to persist exercise progress", e)
        }
    }

    // ── Alerts ──────────────────────────────────────────────────────────────

    private fun handleTooClose(distance: Float) {
        val now = System.currentTimeMillis()
        if (now - lastDistanceSpeakTime > TTS_DISTANCE_THROTTLE_MS) {
            lastDistanceSpeakTime = now
            speak("Please maintain a safe distance from the screen", "DIST")
            showAlertNotification(
                "Move back from the screen",
                "You are ${distance.roundToInt()} cm from the screen. Keep at least 35 cm for comfortable viewing."
            )
            persistMetrics(now, force = true)
        }
    }

    private fun checkBlinkRate(blinks: Int) {
        if (blinks < 8) {
            val now = System.currentTimeMillis()
            if (now - lastBlinkAlertTime > BLINK_ALERT_THROTTLE_MS) {
                lastBlinkAlertTime = now
                speak("You are not blinking enough. Please blink more.", "BLINK")
                showAlertNotification(
                    "Low blink rate",
                    "Only $blinks blinks/min detected. Aim for 15-20 blinks/min to keep your eyes lubricated."
                )
            }
        }
    }

    private fun showFatigueAlert() {
        val mins = (System.currentTimeMillis() - serviceStartTime) / 60_000L
        speak(
            "You have been using the screen for $mins minutes. Please take a short break.",
            "FATIGUE"
        )
        showAlertNotification(
            "Eye fatigue",
            "Screen time: $mins min. Take a 5-minute break and look 20 feet away."
        )
    }

    private fun speak(message: String, utteranceId: String) {
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!powerManager.isInteractive) return
        if (isTtsReady) {
            tts?.speak(message, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        }
    }

    /**
     * Post a heads-up alert for a detected eye-health event. This is used for
     * drowsiness/redness/proximity warnings when the user is in another app, so
     * the warning is visible even though the bubble is out of the way.
     */
    private fun showAlertNotification(title: String, message: String) {
        try {
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(
                    this,
                    android.Manifest.permission.POST_NOTIFICATIONS
                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val notification = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(message)
                .setStyle(NotificationCompat.BigTextStyle().bigText(message))
                .setSmallIcon(R.mipmap.ic_launcher)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .build()
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(ALERT_NOTIFICATION_ID, notification)
        } catch (e: Exception) {
            Log.w(TAG, "Could not post alert notification", e)
        }
    }

    // ── Metrics persistence ─────────────────────────────────────────────────

    private fun persistMetrics(now: Long, force: Boolean = false) {
        if (!force && now - lastMetricsPersistTime < METRICS_PERSIST_INTERVAL_MS) return
        lastMetricsPersistTime = now
        try {
            getSharedPreferences(METRICS_PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_SERVICE_ACTIVE, true)
                .putInt(KEY_DISTANCE_CM, currentDistanceCm)
                .putInt(KEY_BLINK_RATE, currentBlinkRate)
                .putInt(KEY_FATIGUE_SCORE, currentFatigueScore)
                .putFloat(KEY_REDNESS_INDEX, currentRednessIndex)
                .putInt(KEY_DROWSY_EVENTS, drowsyEvents)
                .putBoolean(KEY_FACE_PRESENT, facePresent)
                .putFloat(KEY_CONFIDENCE, currentConfidence)
                .putFloat(KEY_DISTANCE_CONFIDENCE, currentDistanceConfidence)
                .putFloat(KEY_PERCLOS, currentPerclos)
                .putFloat(KEY_BLINK_QUALITY, currentBlinkQuality)
                .putFloat(KEY_HEAD_YAW, currentHeadYaw)
                .putFloat(KEY_HEAD_ROLL, currentHeadRoll)
                .putLong(KEY_UPDATED_AT, now)
                .apply()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to persist metrics", e)
        }
    }

    private fun setServiceActive(active: Boolean) {
        try {
            getSharedPreferences(METRICS_PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_SERVICE_ACTIVE, active)
                .putLong(KEY_UPDATED_AT, System.currentTimeMillis())
                .apply()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to update service state", e)
        }
    }

    /**
     * A covered camera, a face-down phone, or a switched app must not keep
     * showing the last known distance. Clear all live face metrics quickly.
     */
    private fun resetStaleLiveMetrics() {
        val now = System.currentTimeMillis()
        pruneBlinkWindow(now)
        currentBlinkRate = if (blinkTimestamps.isEmpty()) -1 else blinkTimestamps.size

        if (facePresent && now - lastFaceDetectedTime > FACE_STALE_MS) {
            facePresent = false
            currentConfidence = 0f
            currentDistanceConfidence = 0f
            currentDistanceCm = -1
            currentBlinkRate = -1
            currentHeadYaw = 0f
            currentHeadRoll = 0f
            distanceHistory.clear()
            // Do not wipe the rolling blink window: recent blinks remain valid
            // for the live rate when the face comes back a moment later.
            blinkInProgress = false
            blinkMinOpenness = 1f
            tooCloseSince = 0L
            isTooCloseConfirmed = false
            persistMetrics(now, force = true)
            if (exerciseActive) updateExerciseVerification(null, now, null)
        }
    }

    // ── Calibration ─────────────────────────────────────────────────────────

    /**
     * One-point calibration: the user holds the phone at a known distance and
     * the service scales the focal length so that distance matches. This is
     * persisted and applied to all future estimates.
     */
    private fun calibrateDistance(knownDistanceCm: Float) {
        if (knownDistanceCm < 20f || knownDistanceCm > 120f) return
        if (currentDistanceCm <= 0) return
        val ratio = knownDistanceCm / currentDistanceCm.toFloat()
        val nextScale = (focalScale * ratio).coerceIn(0.6f, 1.6f)
        focalScale = nextScale
        focalLengthPx = 0f // recompute from intrinsics with the new scale
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putFloat(KEY_FOCAL_SCALE, nextScale)
            .putFloat(KEY_CALIBRATED_DISTANCE_CM, knownDistanceCm)
            .apply()
        Log.d(TAG, "Distance calibrated at ${knownDistanceCm}cm -> focalScale=$nextScale")
    }

    private fun buildForegroundNotification() = NotificationCompat.Builder(this, CHANNEL_ID)
        .setContentTitle("VisionGuard is monitoring")
        .setContentText(
            if (isBubbleVisible) {
                "Distance, blink, drowsiness and redness checks are active"
            } else {
                "Monitoring continues with the bubble hidden"
            }
        )
        .setSmallIcon(R.mipmap.ic_launcher)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .addAction(
            android.R.drawable.ic_menu_view,
            if (isBubbleVisible) "Hide bubble" else "Show bubble",
            PendingIntent.getService(
                this, 1,
                Intent(this, VisionGuardOverlayService::class.java).apply {
                    action = if (isBubbleVisible) ACTION_HIDE_BUBBLE else ACTION_SHOW_BUBBLE
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        )
        .addAction(
            android.R.drawable.ic_menu_close_clear_cancel,
            "Stop monitoring",
            PendingIntent.getService(
                this, 0,
                Intent(this, VisionGuardOverlayService::class.java).apply { action = ACTION_STOP },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        )
        .build()

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "VisionGuard service", NotificationManager.IMPORTANCE_LOW)
            )
            manager.createNotificationChannel(
                NotificationChannel(ALERT_CHANNEL_ID, "VisionGuard alerts", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Distance, blink, drowsiness, redness and rest alerts"
                    enableVibration(true)
                }
            )
        }
    }

    // ── Wake lock ───────────────────────────────────────────────────────────

    private fun acquireWakeLock() {
        try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (wakeLock == null) {
                wakeLock = powerManager.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "VisionGuard::OverlayWakeLock"
                ).apply { setReferenceCounted(false) }
            }
            if (wakeLock?.isHeld != true) {
                wakeLock?.acquire(10 * 60 * 1000L)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not acquire wake lock", e)
        }
    }

    private fun renewWakeLock() {
        try {
            if (wakeLock?.isHeld != true) acquireWakeLock()
        } catch (e: Exception) {
            Log.w(TAG, "Could not renew wake lock", e)
        }
    }

    private fun unbindOwnCameraUseCases() {
        val provider = cameraProvider ?: return
        try {
            previewUseCase?.let { provider.unbind(it) }
        } catch (_: Exception) {
        }
        try {
            analysisUseCase?.let { provider.unbind(it) }
        } catch (_: Exception) {
        }
        camera = null
    }

    private fun pauseCameraInternal() {
        cameraPausedForTest = true
        if (Looper.myLooper() == Looper.getMainLooper()) {
            unbindOwnCameraUseCases()
        } else {
            handler.post { unbindOwnCameraUseCases() }
        }
    }

    private fun resumeCameraInternal() {
        cameraPausedForTest = false
        lastFrameAt = 0L
        if (Looper.myLooper() == Looper.getMainLooper()) {
            ensureCameraAlive()
        } else {
            handler.post { ensureCameraAlive() }
        }
    }

    override fun onDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        super.onDestroy()
        handler.removeCallbacks(periodicCheckRunnable)
        if (::windowManager.isInitialized && ::overlayView.isInitialized) {
            try { windowManager.removeView(overlayView) } catch (_: Exception) { }
        }
        unbindOwnCameraUseCases()
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) { }
        wakeLock = null
        tts?.stop(); tts?.shutdown()
        cameraExecutor.shutdown()
        setServiceActive(false)
        Log.d(TAG, "Service stopped")
    }

    private var lastBlinkWindowStart = System.currentTimeMillis()
}
