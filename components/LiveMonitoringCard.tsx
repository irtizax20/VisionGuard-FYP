/**
 * LiveMonitoringCard.tsx
 *
 * Real-time readout of the native background monitoring service: distance,
 * blink rate, fatigue, redness and drowsiness events. It also drives the
 * permission/start flow so the camera service actually runs in the background.
 */

import { Ionicons } from '@expo/vector-icons';
import { useCameraPermissions } from 'expo-camera';
import React, { useMemo } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useMonitoring } from '../contexts/MonitoringContext';
import { useTheme } from '../hooks/useTheme';
import { GlassIcon, GlassSurface } from './glass';

function metricTone(value: number, warnBelow: number | null, warnAbove: number | null, colors: ReturnType<typeof useTheme>['colors']) {
  if (value < 0) return colors.textSecondary;
  if (warnBelow !== null && value > 0 && value < warnBelow) return colors.warning;
  if (warnAbove !== null && value > warnAbove) return colors.error;
  return colors.success;
}

export default function LiveMonitoringCard(): React.JSX.Element | null {
  const { colors, fonts } = useTheme();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const {
    snapshot,
    live,
    serviceActive,
    overlayGranted,
    isStarting,
    error,
    startMonitoring,
    openOverlaySettings,
  } = useMonitoring();

  const distance = snapshot?.distanceCm ?? -1;
  const blinkRate = snapshot?.blinkRate ?? -1;
  const fatigue = snapshot?.fatigueScore ?? 0;
  const redness = snapshot?.rednessIndex ?? 0;
  const drowsyEvents = snapshot?.drowsyEvents ?? 0;

  const distanceTone = useMemo(
    () => metricTone(distance, 35, null, colors),
    [distance, colors],
  );
  const blinkTone = useMemo(() => metricTone(blinkRate, 12, null, colors), [blinkRate, colors]);
  const fatigueTone = useMemo(() => metricTone(fatigue, null, 60, colors), [fatigue, colors]);

  if (Platform.OS !== 'android') {
    return (
      <GlassSurface
        variant="card"
        blur={false}
        style={styles.cardShell}
        contentStyle={styles.cardContent}
      >
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <GlassIcon name="videocam-outline" size={17} color={colors.primary} />
            <Text style={[styles.title, { color: colors.text, fontSize: fonts.large }]}>
              Live monitoring
            </Text>
          </View>
        </View>
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          Real-time distance and blink monitoring runs on Android. Reports and
          guided exercises are available on this device.
        </Text>
      </GlassSurface>
    );
  }

  const needsOverlay = !overlayGranted;
  const needsCamera = !cameraPermission?.granted;

  return (
    <GlassSurface
      variant="card"
      blur={false}
      style={styles.cardShell}
      contentStyle={styles.cardContent}
    >
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <GlassIcon name="videocam-outline" size={17} color={colors.primary} />
          <Text style={[styles.title, { color: colors.text, fontSize: fonts.large }]}>
            Live monitoring
          </Text>
        </View>
        <View style={styles.statusPill}>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: live ? colors.success : serviceActive ? colors.warning : colors.textSecondary },
            ]}
          />
          <Text style={[styles.statusText, { color: colors.textSecondary }]}>
            {live ? 'Live' : serviceActive ? 'Starting' : 'Off'}
          </Text>
        </View>
      </View>

      {serviceActive || live ? (
        <>
          <View style={styles.grid}>
            <Metric
              icon="resize-outline"
              label="Distance"
              value={distance > 0 ? `${distance} cm` : '—'}
              tone={distanceTone}
              hint={distance > 0 && distance < 35 ? 'Too close' : 'Safe range'}
              colors={colors}
            />
            <Metric
              icon="eye-outline"
              label="Blink rate"
              value={blinkRate > 0 ? `${blinkRate}/min` : '—'}
              tone={blinkTone}
              hint={blinkRate > 0 && blinkRate < 12 ? 'Blink more' : 'Normal'}
              colors={colors}
            />
            <Metric
              icon="pulse-outline"
              label="Fatigue"
              value={`${Math.round(fatigue)}%`}
              tone={fatigueTone}
              hint={fatigue > 60 ? 'High strain' : fatigue > 35 ? 'Rising' : 'Low'}
              colors={colors}
            />
            <Metric
              icon="water-outline"
              label="Redness"
              value={`${Math.round(redness * 100)}%`}
              tone={redness > 0.16 ? colors.warning : colors.success}
              hint={redness > 0.16 ? 'Above baseline' : 'Baseline'}
              colors={colors}
            />
          </View>

          <View style={styles.footerRow}>
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>
              Drowsiness alerts this session: {drowsyEvents}
            </Text>
            {snapshot?.updatedAt ? (
              <Text style={[styles.footerText, { color: colors.textSecondary }]}>
                {live ? 'Updating now' : 'Waiting for camera'}
              </Text>
            ) : null}
          </View>
          <Text style={[styles.helper, { color: colors.textSecondary }]}>
            Runs in the background while you use other apps. Alerts fire for close
            distance, low blinking, drowsiness and redness.
          </Text>
        </>
      ) : (
        <>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            Turn on the camera service to get real-time distance, blink, fatigue,
            drowsiness and redness alerts — even while you use other apps.
          </Text>

          <View style={styles.permissionList}>
            <PermissionRow
              label="Display over other apps"
              granted={overlayGranted}
              colors={colors}
            />
            <PermissionRow
              label="Camera access"
              granted={cameraPermission?.granted ?? false}
              colors={colors}
            />
          </View>

          {needsCamera ? (
            <TouchableOpacity
              style={[styles.button, { backgroundColor: colors.primary }]}
              onPress={() => void requestCameraPermission()}
              disabled={isStarting}
            >
              <Ionicons name="camera-outline" size={17} color={colors.textOnPrimary} />
              <Text style={[styles.buttonText, { color: colors.textOnPrimary }]}>
                Allow camera
              </Text>
            </TouchableOpacity>
          ) : needsOverlay ? (
            <TouchableOpacity
              style={[styles.button, { backgroundColor: colors.primary }]}
              onPress={() => void openOverlaySettings()}
              disabled={isStarting}
            >
              <Ionicons name="layers-outline" size={17} color={colors.textOnPrimary} />
              <Text style={[styles.buttonText, { color: colors.textOnPrimary }]}>
                Allow display over other apps
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.button, { backgroundColor: colors.primary }]}
              onPress={() => void startMonitoring()}
              disabled={isStarting}
            >
              {isStarting ? (
                <ActivityIndicator size="small" color={colors.textOnPrimary} />
              ) : (
                <Ionicons name="play" size={17} color={colors.textOnPrimary} />
              )}
              <Text style={[styles.buttonText, { color: colors.textOnPrimary }]}>
                {isStarting ? 'Starting…' : 'Start live monitoring'}
              </Text>
            </TouchableOpacity>
          )}
        </>
      )}

      {error ? (
        <Text style={[styles.error, { color: colors.error }]}>{error}</Text>
      ) : null}
    </GlassSurface>
  );
}

function Metric({
  icon,
  label,
  value,
  tone,
  hint,
  colors,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  tone: string;
  hint: string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View style={[styles.metric, { backgroundColor: colors.background }]}>
      <Ionicons name={icon} size={15} color={tone} />
      <Text style={[styles.metricValue, { color: tone }]}>{value}</Text>
      <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.metricHint, { color: colors.textSecondary }]}>{hint}</Text>
    </View>
  );
}

function PermissionRow({
  label,
  granted,
  colors,
}: {
  label: string;
  granted: boolean;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View style={styles.permissionRow}>
      <Ionicons
        name={granted ? 'checkmark-circle' : 'ellipse-outline'}
        size={16}
        color={granted ? colors.success : colors.textSecondary}
      />
      <Text style={[styles.permissionText, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.permissionState, { color: granted ? colors.success : colors.warning }]}>
        {granted ? 'Granted' : 'Required'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  cardShell: { marginBottom: 16 },
  cardContent: { padding: 16 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontWeight: '700' },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 11, fontWeight: '600' },
  body: { fontSize: 12.5, lineHeight: 18 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  metric: {
    flexBasis: '47%',
    flexGrow: 1,
    borderRadius: 12,
    padding: 10,
  },
  metricValue: { fontSize: 20, fontWeight: '800', marginTop: 4 },
  metricLabel: { fontSize: 11, marginTop: 1 },
  metricHint: { fontSize: 10, marginTop: 2 },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    gap: 8,
  },
  footerText: { fontSize: 10.5 },
  helper: { fontSize: 11, lineHeight: 16, marginTop: 8 },
  permissionList: { marginTop: 10, gap: 6 },
  permissionRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  permissionText: { flex: 1, fontSize: 12 },
  permissionState: { fontSize: 11, fontWeight: '700' },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 12,
  },
  buttonText: { fontSize: 13, fontWeight: '700' },
  error: { fontSize: 11, lineHeight: 16, marginTop: 10 },
});
