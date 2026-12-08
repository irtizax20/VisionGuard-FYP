import { AmbientBackdrop, GlassSurface } from '@/components/glass';
import { getGlassTokens, glassBorderWidth } from '@/constants/glass';
import { useTheme } from '@/hooks/useTheme';
import BlinkDetectionService, { BlinkDetectionResult } from '@/services/BlinkDetectionService';
import BlinkTrackingService from '@/services/BlinkTrackingService';
import EyeImageCaptureService, { EyeImageData } from '@/services/EyeImageCaptureService';
import ActivityLogService from '../services/ActivityLogService';
import { Ionicons } from '@expo/vector-icons';
import { useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import * as Speech from 'expo-speech';
import React, { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Animated,
    Easing,
    Image,
    Platform,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRewards } from '../contexts/RewardsContext';

export default function BlinkTestScreen() {
  const { colors: theme, isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, theme, isHighContrast);
  const { award } = useRewards();
  
  const [permission, requestPermission] = useCameraPermissions();
  const [isDetecting, setIsDetecting] = useState(false);
  const [currentBlinkCount, setCurrentBlinkCount] = useState(0);
  const [currentDistanceMeasurements, setCurrentDistanceMeasurements] = useState(0);
  const [result, setResult] = useState<BlinkDetectionResult | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [eyeCaptureEnabled, setEyeCaptureEnabled] = useState(true);
  const [capturedEyeImages, setCapturedEyeImages] = useState<EyeImageData | null>(null);
  const [tooCloseWarning, setTooCloseWarning] = useState(false);
  const lastSpokeRef = useRef<number>(0);

  // Animation for the detecting indicator
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const blinkFlashAnim = useRef(new Animated.Value(1)).current;

  const startPulse = () => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.15, duration: 700, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 700, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
      ])
    ).start();
  };

  const stopPulse = () => {
    pulseAnim.stopAnimation();
    pulseAnim.setValue(1);
  };

  const flashBlinkIndicator = () => {
    Animated.sequence([
      Animated.timing(blinkFlashAnim, { toValue: 0.3, duration: 80, useNativeDriver: true }),
      Animated.timing(blinkFlashAnim, { toValue: 1, duration: 150, useNativeDriver: true }),
    ]).start();
  };

  // Countdown timer
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (isDetecting) {
      setCountdown(30);
      interval = setInterval(() => {
        setCountdown(prev => {
          if (prev <= 1) {
            if (interval) clearInterval(interval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => { if (interval) clearInterval(interval); };
  }, [isDetecting]);

  // Use a ref so we can attach/detach listeners synchronously (not via React state)
  const removeBlinkListenerRef = useRef<(() => void) | null>(null);
  const removeDistListenerRef  = useRef<(() => void) | null>(null);
  const isDetectingRef = useRef(false);

  const attachListeners = () => {
    // Blink listener — fires on every single blink immediately
    removeBlinkListenerRef.current = BlinkDetectionService.onBlinkDetected((count) => {
      setCurrentBlinkCount(count);
      flashBlinkIndicator();
    });
    // Distance warning listener
    removeDistListenerRef.current = BlinkDetectionService.onDistanceWarning((distance) => {
      setCurrentDistanceMeasurements(prev => prev + 1);
      setTooCloseWarning(true);
      const now = Date.now();
      if (now - lastSpokeRef.current > 10000) {
        Speech.speak('Please maintain a safe distance from the screen', { rate: 0.9 });
        lastSpokeRef.current = now;
      }
      setTimeout(() => setTooCloseWarning(false), 2500);
    });
  };

  const detachListeners = () => {
    removeBlinkListenerRef.current?.();
    removeDistListenerRef.current?.();
    removeBlinkListenerRef.current = null;
    removeDistListenerRef.current  = null;
  };

  // Unmount cleanup only
  useEffect(() => {
    return () => {
      detachListeners();
      if (isDetectingRef.current) {
        BlinkDetectionService.stopDetection().catch(() => {});
      }
    };
  }, []);

  const handleStartTest = async () => {
    try {
      if (!permission?.granted) {
        const result = await requestPermission();
        if (!result.granted) {
          Alert.alert('Permission required', 'Camera permission is required for blink detection');
          return;
        }
        if (Platform.OS === 'android') {
          await new Promise(resolve => setTimeout(resolve, 200));
        }
      }

      if (eyeCaptureEnabled) {
        await EyeImageCaptureService.requestGalleryPermissions();
        try {
          await EyeImageCaptureService.enableEyeCapture();
        } catch (error) {
          console.error('Failed to enable eye capture:', error);
        }
      }

      setResult(null);
      setCurrentBlinkCount(0);
      setCurrentDistanceMeasurements(0);
      setCapturedEyeImages(null);
      setIsDetecting(true);
      isDetectingRef.current = true;
      startPulse();

      // Attach listeners NOW (synchronously, before the native session starts)
      // This avoids the React state → useEffect → re-render race condition
      attachListeners();

      const detectionResult = await BlinkDetectionService.runDetectionSession();
      setResult(detectionResult);
      setIsDetecting(false);
      isDetectingRef.current = false;
      detachListeners();
      stopPulse();

      if (eyeCaptureEnabled) {
        try {
          await EyeImageCaptureService.disableEyeCapture();
          await new Promise(resolve => setTimeout(resolve, 1000));
          const eyeImages = await EyeImageCaptureService.getLatestEyeImages();
          if (eyeImages) {
            setCapturedEyeImages(eyeImages);
            await EyeImageCaptureService.saveToGallery(eyeImages, true);
          }
        } catch (error) {
          console.error('Failed to get eye images:', error);
        }
      }

      try {
        await BlinkTrackingService.saveBlinkData(detectionResult);
        await BlinkTrackingService.saveBlinkSession(detectionResult);
        void ActivityLogService.log(
          'blink_test',
          `Completed a blink check: ${detectionResult.blinkCount} blinks in ${detectionResult.durationSeconds}s`
        );
      } catch (saveError) {
        console.error('Failed to save blink data:', saveError);
      }

      let pointsLine = '';
      try {
        const awardResult = await award('blink_test');
        if (awardResult.awarded) {
          pointsLine = `\n\nNice work. You earned ${awardResult.points} care points.`;
        }
      } catch {
        // Points are a bonus; the check itself still counts.
      }

      Alert.alert(
        'Blink check complete',
        `Blinks: ${detectionResult.blinkCount}\nAvg Distance: ${detectionResult.averageScreenDistance.toFixed(1)} cm\nMeasurements: ${detectionResult.distanceMeasurements}/5\nDuration: ${detectionResult.durationSeconds}s\n\nData saved to your profile.${pointsLine}`,
        [{ text: 'OK' }]
      );

    } catch (error: any) {
      console.error('Start detection error:', error);
      Alert.alert('Error', error.message || 'Failed to start detection');
      setIsDetecting(false);
      isDetectingRef.current = false;
      detachListeners();
      stopPulse();
      if (eyeCaptureEnabled) {
        try { await EyeImageCaptureService.disableEyeCapture(); } catch (e) {}
      }
    }
  };

  const handleStopTest = async () => {
    try {
      await BlinkDetectionService.stopDetection();
    } catch (e) {
      console.log('Error stopping early:', e);
    }
    isDetectingRef.current = false;
    detachListeners();
    setIsDetecting(false);
    stopPulse();
    Alert.alert('Detection cancelled', 'Detection was stopped early.', [{ text: 'OK' }]);
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]}>
      <AmbientBackdrop />
      <View style={[styles.header, { backgroundColor: glass.fillStrong, borderBottomWidth: glassBorderWidth, borderBottomColor: glass.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.text, flex: 1 }]}>Blink & distance test</Text>
      </View>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">

        {/* Detection Status Panel (Native CameraX + ML Kit runs exclusively so no camera conflict) */}
        <GlassSurface variant="card" blur={false} style={styles.detectionPanelShell} contentStyle={styles.detectionPanel}>
          {isDetecting ? (
            <>
              <Animated.View style={[styles.eyeCircle, { backgroundColor: theme.secondary + '18', transform: [{ scale: pulseAnim }], borderWidth: 2, borderColor: theme.secondary }]}>
                <Animated.View style={{ opacity: blinkFlashAnim }}>
                  <Ionicons name="eye-outline" size={52} color={theme.secondary} />
                </Animated.View>
              </Animated.View>

              <Text style={[styles.activeLabel, { color: theme.secondary, marginTop: 10 }]}>Detection active</Text>
              <Text style={[styles.activeSub, { color: theme.textSecondary }]}>Keep your face in front of the front camera</Text>

              {/* Live Stats */}
              <View style={styles.liveStatsRow}>
                <View style={[styles.liveStat, { backgroundColor: theme.background }]}>
                  <Animated.Text style={[styles.liveStatValue, { color: theme.secondary, opacity: blinkFlashAnim }]}>
                    {currentBlinkCount}
                  </Animated.Text>
                  <Text style={[styles.liveStatLabel, { color: theme.textSecondary }]}>Blinks</Text>
                </View>
                <View style={[styles.liveStat, { backgroundColor: theme.background }]}>
                  <Text style={[styles.liveStatValue, { color: theme.info }]}>{countdown}s</Text>
                  <Text style={[styles.liveStatLabel, { color: theme.textSecondary }]}>Remaining</Text>
                </View>
              </View>

              {/* Distance Warning */}
              {tooCloseWarning && (
                <View style={[styles.warningBanner, { backgroundColor: theme.errorSoft, borderColor: theme.error }]}>
                  <Ionicons name="warning" size={20} color={theme.error} />
                  <Text style={[styles.warningText, { color: theme.error }]}>Too close — move back</Text>
                </View>
              )}
            </>
          ) : (
            <>
              <View style={[styles.eyeCircle, { backgroundColor: theme.background, borderWidth: 1, borderColor: theme.border }]}>
                <Ionicons name="eye-outline" size={48} color={theme.secondary} />
              </View>
              <Text style={[styles.readyLabel, { color: theme.text }]}>Ready to detect</Text>
              <Text style={[styles.activeSub, { color: theme.textSecondary }]}>
                Tap Start below — ML Kit tracks your blinks and viewing distance using the front camera
              </Text>
            </>
          )}
        </GlassSurface>

        {/* Stats Display */}
        <View style={styles.statsContainer}>
          <GlassSurface variant="card" blur={false} style={styles.statCard} contentStyle={styles.statCardContent}>
            <Ionicons name="eye" size={24} color={theme.secondary} />
            <Text style={[styles.statLabel, { color: theme.textSecondary }]}>Blinks</Text>
            <Text style={[styles.statValue, { color: theme.text }]}>{currentBlinkCount}</Text>
          </GlassSurface>
          <GlassSurface variant="card" blur={false} style={styles.statCard} contentStyle={styles.statCardContent}>
            <Ionicons name="resize" size={24} color={theme.info} />
            <Text style={[styles.statLabel, { color: theme.textSecondary }]}>Distance checks</Text>
            <Text style={[styles.statValue, { color: theme.text }]}>{currentDistanceMeasurements}</Text>
          </GlassSurface>
          {countdown > 0 && (
            <GlassSurface variant="card" blur={false} style={styles.statCard} contentStyle={styles.statCardContent}>
              <Ionicons name="time" size={24} color={theme.warning} />
              <Text style={[styles.statLabel, { color: theme.textSecondary }]}>Time left</Text>
              <Text style={[styles.statValue, { color: theme.text }]}>{countdown}s</Text>
            </GlassSurface>
          )}
        </View>

        {/* Results */}
        {result && (
          <GlassSurface variant="card" blur={false} style={styles.resultsShell} contentStyle={styles.resultsContainer}>
            <Text style={[styles.resultsTitle, { color: theme.text }]}>Final results</Text>
            {[
              ['Total blinks', `${result.blinkCount}`],
              ['Average distance', `${result.averageScreenDistance.toFixed(1)} cm`],
              ['Distance checks', `${result.distanceMeasurements}/5`],
              ['Duration', `${result.durationSeconds}s`],
            ].map(([label, value]) => (
              <View key={label} style={[styles.resultRow, { borderBottomColor: theme.border }]}>
                <Text style={[styles.resultLabel, { color: theme.textSecondary }]}>{label}:</Text>
                <Text style={[styles.resultValue, { color: theme.secondary }]}>{value}</Text>
              </View>
            ))}
            {capturedEyeImages && (
              <View style={styles.eyeImagesContainer}>
                <Text style={[styles.eyeImagesTitle, { color: theme.text }]}>Captured eye images</Text>
                <View style={styles.eyeImagesRow}>
                  {[['Left eye', capturedEyeImages.leftEyeUri], ['Right eye', capturedEyeImages.rightEyeUri]].map(([label, uri]) => (
                    <View key={label} style={styles.eyeImageWrapper}>
                      <Text style={[styles.eyeLabel, { color: theme.textSecondary }]}>{label}</Text>
                      <Image source={{ uri }} style={styles.eyeImage} resizeMode="cover" />
                    </View>
                  ))}
                </View>
              </View>
            )}
          </GlassSurface>
        )}

        {/* Controls */}
        <View style={styles.controlsContainer}>
          {!isDetecting ? (
            <TouchableOpacity
              style={[styles.startButton, { backgroundColor: theme.secondary }]}
              onPress={handleStartTest}
            >
              <Ionicons name="play-circle" size={32} color={theme.textOnPrimary} />
              <Text style={[styles.buttonText, { color: theme.textOnPrimary }]}>Start 30-second detection</Text>
            </TouchableOpacity>
          ) : (
            <>
              <View style={styles.detectingIndicator}>
                <ActivityIndicator size="large" color={theme.secondary} />
                <Text style={[styles.detectingText, { color: theme.secondary }]}>
                  Camera is processing in the background…
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.stopButton, { backgroundColor: theme.error }]}
                onPress={handleStopTest}
              >
                <Ionicons name="stop-circle" size={32} color={theme.textOnPrimary} />
                <Text style={[styles.buttonText, { color: theme.textOnPrimary }]}>Stop early</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* Instructions */}
        <GlassSurface variant="card" blur={false} style={styles.instructionsShell} contentStyle={styles.instructionsContainer}>
          <Text style={[styles.instructionTitle, { color: theme.text }]}>Instructions</Text>
          {[
            '• Allow camera permission when prompted',
            '• Sit in front of your camera as usual',
            '• The camera runs invisibly — ML Kit tracks your face',
            '• Blink count updates instantly as you blink',
            '• Distance is checked every 3 seconds',
            '• You\'ll be warned if you\'re too close',
            '• Results appear automatically after 30 seconds',
          ].map(t => (
            <Text key={t} style={[styles.instructionText, { color: theme.textSecondary }]}>{t}</Text>
          ))}

          <View style={styles.settingRow}>
            <View style={styles.settingInfo}>
              <Ionicons name="eye-outline" size={24} color={theme.secondary} />
              <Text style={[styles.settingLabel, { color: theme.text }]}>Capture eye images</Text>
            </View>
            <Switch
              value={eyeCaptureEnabled}
              onValueChange={setEyeCaptureEnabled}
              trackColor={{ false: theme.border, true: theme.secondary + '80' }}
              thumbColor={eyeCaptureEnabled ? theme.secondary : theme.textSecondary}
              disabled={isDetecting}
            />
          </View>

          <TouchableOpacity
            style={[styles.galleryButton, { backgroundColor: theme.info + '20', borderColor: theme.info }]}
            onPress={() => router.push('/eye-images-gallery' as any)}
          >
            <Ionicons name="images-outline" size={20} color={theme.info} />
            <Text style={[styles.galleryButtonText, { color: theme.info }]}>View eye images</Text>
          </TouchableOpacity>
        </GlassSurface>

        <View style={styles.techInfo}>
          <Text style={[styles.techText, { color: theme.textSecondary }]}>Powered by ML Kit face detection</Text>
          <Text style={[styles.techText, { color: theme.textSecondary }]}>Real-time EAR-based blink detection</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingBottom: 20 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 20, paddingVertical: 15,
    zIndex: 10,
  },
  backButton: { marginRight: 15 },
  headerTitle: { fontSize: 19, fontWeight: '700', letterSpacing: -0.2 },
  detectionPanelShell: { margin: 20 },
  detectionPanel: {
    padding: 24,
    alignItems: 'center',
  },
  eyeCircle: {
    width: 120, height: 120, borderRadius: 60,
    justifyContent: 'center', alignItems: 'center', marginBottom: 16,
  },
  cameraContainer: {
    width: 220,
    height: 180,
    borderRadius: 20,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 12,
    borderWidth: 2,
    borderColor: '#6366F1',
    backgroundColor: '#000',
  },
  cameraView: {
    width: '100%',
    height: '100%',
  },
  faceTargetOval: {
    position: 'absolute',
    top: 20,
    left: 45,
    width: 130,
    height: 140,
    borderRadius: 65,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.4)',
    borderStyle: 'dashed',
  },
  scanLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: '#06B6D4',
    shadowColor: '#06B6D4',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 6,
    elevation: 4,
  },
  cameraLiveBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    gap: 5,
  },
  redDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  cameraBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  eyeEmoji: { fontSize: 56 },
  activeLabel: { fontSize: 20, fontWeight: 'bold', marginBottom: 6 },
  readyLabel: { fontSize: 20, fontWeight: 'bold', marginBottom: 6 },
  activeSub: { fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 16 },
  liveStatsRow: { flexDirection: 'row', gap: 16, marginTop: 8 },
  liveStat: {
    flex: 1, alignItems: 'center', padding: 16,
    borderRadius: 14, elevation: 2,
  },
  liveStatValue: { fontSize: 36, fontWeight: '800', fontVariant: ['tabular-nums'] },
  liveStatLabel: { fontSize: 12, marginTop: 4 },
  warningBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginTop: 12, paddingVertical: 10, paddingHorizontal: 20,
    borderRadius: 12, borderWidth: 1.5,
  },
  warningText: { fontSize: 15, fontWeight: 'bold' },
  statsContainer: {
    flexDirection: 'row', justifyContent: 'space-around',
    paddingHorizontal: 20, paddingVertical: 10, gap: 10,
  },
  statCard: {
    flex: 1, minWidth: 90,
  },
  statCardContent: {
    padding: 14, alignItems: 'center',
  },
  statLabel: { fontSize: 11, marginTop: 6, marginBottom: 2 },
  statValue: { fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  resultsShell: { margin: 20 },
  resultsContainer: {
    padding: 20,
  },
  resultsTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 15, textAlign: 'center' },
  resultRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1 },
  resultLabel: { fontSize: 16 },
  resultValue: { fontSize: 16, fontWeight: 'bold' },
  controlsContainer: { paddingHorizontal: 20, paddingVertical: 20 },
  startButton: {
    flexDirection: 'row', padding: 20, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center', gap: 12, elevation: 5,
  },
  stopButton: {
    flexDirection: 'row', padding: 20, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 10, elevation: 5,
  },
  buttonText: { fontSize: 18, fontWeight: 'bold' },
  detectingIndicator: { alignItems: 'center', marginBottom: 20 },
  detectingText: { fontSize: 16, fontWeight: '600', marginTop: 10, textAlign: 'center' },
  instructionsShell: { margin: 20 },
  instructionsContainer: { padding: 20 },
  instructionTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 12 },
  instructionText: { fontSize: 14, marginBottom: 6, lineHeight: 20 },
  settingRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: 20, paddingTop: 15, borderTopWidth: 1, borderTopColor: '#ddd',
  },
  settingInfo: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  settingLabel: { fontSize: 16, fontWeight: '500' },
  galleryButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12,
    borderWidth: 1.5, marginTop: 16, gap: 8,
  },
  galleryButtonText: { fontSize: 15, fontWeight: '600' },
  techInfo: { alignItems: 'center', paddingBottom: 30 },
  techText: { fontSize: 12, marginTop: 4 },
  eyeImagesContainer: { marginTop: 20, paddingTop: 15, borderTopWidth: 1, borderTopColor: '#ddd' },
  eyeImagesTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 15, textAlign: 'center' },
  eyeImagesRow: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center' },
  eyeImageWrapper: { alignItems: 'center' },
  eyeLabel: { fontSize: 14, marginBottom: 8 },
  eyeImage: { width: 120, height: 80, borderRadius: 8, borderWidth: 2, borderColor: '#ddd' },
});
