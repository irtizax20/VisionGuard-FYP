package com.wajahat001.blinkfit

import android.content.Context
import android.graphics.PixelFormat
import android.os.Build
import android.os.CountDownTimer
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import android.graphics.Color
import android.graphics.Typeface
import android.util.Log

/**
 * Full-screen overlay used by two different protections:
 *
 *  - A timed enforced rest, which unlocks automatically when its countdown ends.
 *  - A parent-controlled lock, which has no countdown and stays until the
 *    guardian clears `isLocked` or the daily limit in Firestore.
 */
class ScreenLockView(private val context: Context) {

    private var windowManager: WindowManager? = null
    private var lockView: View? = null
    var isLocked = false
        private set
    var isParentalLock = false
        private set
    private var countdownTimer: CountDownTimer? = null
    private val guideHandler = Handler(Looper.getMainLooper())
    private var guideRunnable: Runnable? = null

    private val restGuides = listOf(
        "Close your eyes softly and relax your forehead.",
        "Blink slowly and completely a few times.",
        "Look at something 20 feet away for 20 seconds.",
        "Roll your eyes gently in a slow circle.",
        "Cup your palms over your closed eyes and breathe.",
    )

    init {
        windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    }

    fun showLockScreen(
        durationSeconds: Int,
        parental: Boolean = false,
        reason: String? = null,
        onFinished: (() -> Unit)? = null,
    ) {
        if (isLocked) {
            // Switching from a rest lock to a parent lock (or back) must replace
            // the existing overlay instead of silently ignoring the new mode.
            if (isParentalLock == parental) return
            unlockScreen()
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            Log.e("ScreenLockView", "Cannot draw overlays! Permission not granted.")
            return
        }

        try {
            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                else
                    WindowManager.LayoutParams.TYPE_PHONE,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_FULLSCREEN,
                PixelFormat.TRANSLUCENT
            )

            // Focusable + touchable so Back, swipes and taps are consumed by the
            // rest screen instead of reaching the app underneath. (Home/Recents
            // still require device-owner kiosk mode to block completely.)
            params.gravity = Gravity.CENTER

            lockView = createView(context, durationSeconds, parental, reason)

            windowManager?.addView(lockView, params)
            isLocked = true
            isParentalLock = parental

            if (parental) {
                Log.d("ScreenLockView", "Parental lock shown (no auto-unlock).")
            } else {
                // Timed rest: count down, rotate through eye exercises and
                // unlock automatically.
                val timeText = lockView?.findViewById<TextView>(1001)
                val guideText = lockView?.findViewById<TextView>(1002)
                val durationMillis = durationSeconds.coerceAtLeast(1) * 1000L

                countdownTimer = object : CountDownTimer(durationMillis, 1000) {
                    override fun onTick(millisUntilFinished: Long) {
                        val minutes = millisUntilFinished / 1000 / 60
                        val seconds = (millisUntilFinished / 1000) % 60
                        timeText?.text = String.format("%02d:%02d", minutes, seconds)
                    }

                    override fun onFinish() {
                        unlockScreen()
                        onFinished?.invoke()
                    }
                }.start()

                var guideIndex = 0
                guideText?.text = restGuides[guideIndex]
                guideRunnable = object : Runnable {
                    override fun run() {
                        if (!isLocked) return
                        guideIndex = (guideIndex + 1) % restGuides.size
                        guideText?.text = restGuides[guideIndex]
                        guideHandler.postDelayed(this, 5_000L)
                    }
                }
                guideHandler.postDelayed(guideRunnable!!, 5_000L)
                Log.d("ScreenLockView", "Screen locked for $durationSeconds seconds.")
            }
        } catch (e: Exception) {
            Log.e("ScreenLockView", "Error showing lock screen", e)
        }
    }

    fun unlockScreen() {
        if (!isLocked) return
        try {
            countdownTimer?.cancel()
            countdownTimer = null
            guideRunnable?.let { guideHandler.removeCallbacks(it) }
            guideRunnable = null
            lockView?.let {
                windowManager?.removeView(it)
            }
            lockView = null
            isLocked = false
            isParentalLock = false
            Log.d("ScreenLockView", "Screen unlocked.")
        } catch (e: Exception) {
            Log.e("ScreenLockView", "Error unlocking screen", e)
        }
    }

    private fun createView(
        context: Context,
        durationSeconds: Int,
        parental: Boolean,
        reason: String?,
    ): View {
        val layout = LinearLayout(context)
        layout.orientation = LinearLayout.VERTICAL
        layout.gravity = Gravity.CENTER
        layout.setBackgroundColor(Color.parseColor(if (parental) "#0B0F1A" else "#E53935"))
        layout.isClickable = true
        layout.isFocusable = true
        layout.isFocusableInTouchMode = true
        layout.setOnKeyListener { _, _, _ -> true }

        // Hide status/navigation bars while the lock screen is visible.
        layout.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            )

        val titleParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )
        titleParams.setMargins(0, 0, 0, 50)

        val titleText = TextView(context).apply {
            text = if (parental) "Parent has locked this device" else "Forced rest time"
            textSize = 32f
            setTextColor(Color.WHITE)
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            layoutParams = titleParams
        }

        val restDurationText = if (durationSeconds < 60) {
            "$durationSeconds second${if (durationSeconds == 1) "" else "s"}"
        } else {
            val restMinutes = (durationSeconds + 59) / 60
            "$restMinutes minute${if (restMinutes == 1) "" else "s"}"
        }
        val descText = TextView(context).apply {
            text = if (parental) {
                reason ?: "Your daily screen-time limit has been reached. Ask a parent or guardian to unlock this device."
            } else {
                "You have been using your device for a long time without a break.\n\nPlease rest your eyes for $restDurationText."
            }
            textSize = 19f
            setTextColor(if (parental) Color.parseColor("#CBD5E1") else Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(48, 0, 48, 56)
        }

        layout.addView(titleText)
        layout.addView(descText)

        if (!parental) {
            val timerText = TextView(context).apply {
                id = 1001
                text = String.format("%02d:%02d", durationSeconds / 60, durationSeconds % 60)
                textSize = 56f
                setTextColor(Color.WHITE)
                setTypeface(null, Typeface.BOLD)
            }
            layout.addView(timerText)

            val guideText = TextView(context).apply {
                id = 1002
                text = "Close your eyes softly and relax your forehead."
                textSize = 16f
                setTextColor(Color.parseColor("#FFF3F3"))
                gravity = Gravity.CENTER
                setPadding(48, 28, 48, 0)
            }
            layout.addView(guideText)
        } else {
            val footer = TextView(context).apply {
                text = "Protected session · Guardian unlock required"
                textSize = 12f
                setTextColor(Color.parseColor("#8A9BA8"))
                gravity = Gravity.CENTER
                setPadding(32, 0, 32, 0)
            }
            layout.addView(footer)
        }

        // Block touches
        layout.setOnTouchListener { _, _ -> true }

        return layout
    }
}
