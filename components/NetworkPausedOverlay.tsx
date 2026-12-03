/**
 * NetworkPausedOverlay.tsx
 *
 * Full screen notice shown on a child device while a guardian has paused
 * connectivity from the parent dashboard.
 *
 * Android does not allow a normal app to switch Wi-Fi off silently. This
 * overlay blocks app use instead, and offers a shortcut to the system Wi-Fi
 * settings so the device can be disconnected manually or via device-owner
 * (MDM) provisioning.
 */

import { Ionicons } from '@expo/vector-icons';
import * as IntentLauncher from 'expo-intent-launcher';
import React, { useEffect } from 'react';
import { BackHandler, Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../hooks/useTheme';

interface Props {
  visible: boolean;
}

export default function NetworkPausedOverlay({ visible }: Props): React.JSX.Element | null {
  const { colors, fonts } = useTheme();

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [visible]);

  if (!visible) return null;

  const openWifiSettings = () => {
    if (Platform.OS === 'android') {
      void IntentLauncher.startActivityAsync('android.settings.WIFI_SETTINGS').catch(() => {
        void Linking.openSettings();
      });
      return;
    }
    void Linking.openSettings();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.iconWrap, { backgroundColor: colors.warningSoft }]}>
        <Ionicons name="wifi-outline" size={44} color={colors.warning} />
        <View style={[styles.slash, { backgroundColor: colors.warning }]} />
      </View>

      <Text style={[styles.title, { color: colors.text, fontSize: fonts.xxlarge }]}>
        Internet paused
      </Text>
      <Text style={[styles.body, { color: colors.textSecondary }]}>
        A guardian has paused connectivity for this device. The app will unlock
        automatically when they turn it back on.
      </Text>

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Ionicons name="information-circle-outline" size={18} color={colors.primary} />
        <Text style={[styles.cardText, { color: colors.textSecondary }]}>
          You can also disconnect Wi-Fi from the system settings. Mobile data may
          still be active until it is turned off there too.
        </Text>
      </View>

      <TouchableOpacity
        onPress={openWifiSettings}
        style={[styles.button, { backgroundColor: colors.primary }]}
        activeOpacity={0.85}
      >
        <Ionicons name="settings-outline" size={17} color={colors.textOnPrimary} />
        <Text style={[styles.buttonText, { color: colors.textOnPrimary }]}>
          Open Wi-Fi settings
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  iconWrap: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },
  slash: {
    position: 'absolute',
    width: 56,
    height: 3,
    borderRadius: 2,
    transform: [{ rotate: '-45deg' }],
  },
  title: { fontWeight: '800', marginBottom: 10, textAlign: 'center' },
  body: { fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 20 },
  card: {
    flexDirection: 'row',
    gap: 9,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    marginBottom: 24,
  },
  cardText: { flex: 1, fontSize: 12, lineHeight: 18 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 13,
    width: '100%',
  },
  buttonText: { fontSize: 15, fontWeight: '700' },
});
