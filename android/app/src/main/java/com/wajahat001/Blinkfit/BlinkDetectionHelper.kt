package com.wajahat001.blinkfit

import android.util.Log
import com.google.mlkit.vision.face.Face
import kotlin.math.abs

/**
 * Helper class for blink detection and distance calculation
 * Uses ML Kit's eye openness probability for accurate blink detection
 */
class BlinkDetectionHelper {
    
    companion object {
        private const val TAG = "BlinkDetectionHelper"
        
        // Blink detection parameters - time-bounded hysteresis state machine
        // so both quick natural blinks (1 frame) and slow blinks are counted.
        private const val BLINK_START_OPENNESS = 0.50f
        private const val BLINK_END_OPENNESS = 0.62f
        private const val MIN_BLINK_MS = 50L
        private const val MAX_BLINK_MS = 1000L
        
        // Distance calculation parameters
        // Improved focal length estimation (will be calibrated per device if possible)
        private const val DEFAULT_FOCAL_LENGTH = 700f // More realistic default
        private const val KNOWN_FACE_WIDTH = 14.0f // cm (average adult face width)
        
        // Focal length range for validation
        private const val MIN_FOCAL_LENGTH = 400f
        private const val MAX_FOCAL_LENGTH = 1500f
    }
    
    // Blink tracking state
    private var blinkCounter = 0
    private var blinkInProgress = false
    private var blinkStartedAt = 0L
    
    // Distance tracking with focal length calibration
    private val distanceMeasurements = mutableListOf<Float>()
    private var calibratedFocalLength: Float? = null
    
    /**
     * Process face for blink detection using ML Kit's eye openness probability
     * This is more accurate than fake landmarks
     */
    fun processBlink(face: Face): Boolean {
        val leftEyeOpen = face.leftEyeOpenProbability
        val rightEyeOpen = face.rightEyeOpenProbability

        if (leftEyeOpen == null || rightEyeOpen == null) {
            return false
        }

        val avgEyeOpen = (leftEyeOpen + rightEyeOpen) / 2.0f
        val now = System.currentTimeMillis()

        if (!blinkInProgress) {
            if (avgEyeOpen < BLINK_START_OPENNESS) {
                blinkInProgress = true
                blinkStartedAt = now
            }
            return false
        }

        val elapsed = now - blinkStartedAt
        val reopened = avgEyeOpen > BLINK_END_OPENNESS
        val timedOut = elapsed > MAX_BLINK_MS
        if (!reopened && !timedOut) {
            return false
        }

        var blinkDetected = false
        if (elapsed in MIN_BLINK_MS..MAX_BLINK_MS) {
            blinkCounter++
            blinkDetected = true
            Log.d(TAG, "✅ Blink #$blinkCounter detected! (avgEyeOpen=$avgEyeOpen, ${elapsed}ms)")
        }

        blinkInProgress = false
        blinkStartedAt = 0L
        return blinkDetected
    }

    fun resetTransientBlinkState() {
        blinkInProgress = false
        blinkStartedAt = 0L
    }
    
    /**
     * Calculate distance from camera using face width
     * Uses calibrated focal length if available, otherwise default
     */
    fun calculateDistance(face: Face, imageWidth: Int): Float? {
        val boundingBox = face.boundingBox
        val faceWidthPixels = boundingBox.width().toFloat()
        
        if (faceWidthPixels <= 0 || faceWidthPixels > imageWidth) {
            Log.w(TAG, "Invalid face width: $faceWidthPixels px")
            return null
        }
        
        // Use calibrated focal length if available, otherwise default
        val focalLength = calibratedFocalLength ?: DEFAULT_FOCAL_LENGTH
        
        // Calculate distance using pinhole camera model
        val distance = (KNOWN_FACE_WIDTH * focalLength) / faceWidthPixels
        
        // Validate reasonable distance (20cm to 200cm)
        if (distance < 20f || distance > 200f) {
            Log.w(TAG, "Distance out of range: $distance cm")
            return null
        }
        
        Log.d(TAG, "Distance: ${distance.toInt()} cm (Face: ${faceWidthPixels.toInt()}px, FL: ${focalLength.toInt()})")
        
        return distance
    }
    
    /**
     * Calibrate focal length using known distance
     * Call this when user is at a known distance (e.g., 50cm)
     */
    fun calibrateFocalLength(face: Face, knownDistanceCm: Float) {
        val boundingBox = face.boundingBox
        val faceWidthPixels = boundingBox.width().toFloat()
        
        if (faceWidthPixels > 0) {
            val calculatedFL = (knownDistanceCm * faceWidthPixels) / KNOWN_FACE_WIDTH
            
            // Validate focal length is in reasonable range
            if (calculatedFL in MIN_FOCAL_LENGTH..MAX_FOCAL_LENGTH) {
                calibratedFocalLength = calculatedFL
                Log.i(TAG, "✅ Focal length calibrated: $calculatedFL (was using $DEFAULT_FOCAL_LENGTH)")
            } else {
                Log.w(TAG, "Calibration failed: FL=$calculatedFL out of range")
            }
        }
    }
    
    fun addDistanceMeasurement(distance: Float) {
        distanceMeasurements.add(distance)
        Log.d(TAG, "Distance measurement added: $distance cm (Total: ${distanceMeasurements.size})")
    }
    
    fun getBlinkCount(): Int = blinkCounter
    
    fun getAverageDistance(): Float {
        return if (distanceMeasurements.isEmpty()) {
            0f
        } else {
            distanceMeasurements.average().toFloat()
        }
    }
    
    fun getDistanceMeasurementCount(): Int = distanceMeasurements.size
    
    fun reset() {
        blinkCounter = 0
        blinkInProgress = false
        blinkStartedAt = 0L
        distanceMeasurements.clear()
        Log.d(TAG, "Helper reset")
    }
}
