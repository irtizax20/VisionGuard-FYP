package com.wajahat001.blinkfit

import java.lang.ref.WeakReference

/**
 * Tracks whether MainActivity is actually visible. The ActivityManager process
 * importance heuristic is unreliable on modern Android (especially with an
 * overlay window attached), so the service uses this flag for reminders and for
 * deciding whether to bring the app forward.
 */
object AppVisibility {
    @Volatile
    var isForeground: Boolean = false

    private var activityRef: WeakReference<MainActivity>? = null

    fun attach(activity: MainActivity) {
        activityRef = WeakReference(activity)
    }

    fun detach(activity: MainActivity) {
        if (activityRef?.get() === activity) {
            activityRef = null
        }
    }

    fun current(): MainActivity? = activityRef?.get()
}
