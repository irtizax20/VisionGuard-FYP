/**
 * AriaWelcome.tsx
 *
 * Once-per-day greeting that puts Aria on screen when the app opens. It is a
 * modal rather than forced navigation, so the user can go straight to their
 * dashboard with "Maybe later" while still seeing a live, breathing avatar.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTheme } from '../hooks/useTheme';
import { getGlassTokens } from '../constants/glass';
import EnforcedBreakService from '../services/EnforcedBreakService';
import { localDateKey } from '../utils/eyeHealthMetrics';
import AssistantAvatar from './AssistantAvatar';

const STORAGE_KEY = '@visionguard:aria_welcome_date';

interface Props {
  name: string;
}

export default function AriaWelcome({ name }: Props): React.JSX.Element | null {
  const router = useRouter();
  const { colors, fonts, borderRadius, isDark, isHighContrast } = useTheme();
  const glass = React.useMemo(
    () => getGlassTokens(isDark, colors, isHighContrast),
    [isDark, colors, isHighContrast],
  );
  const [visible, setVisible] = useState(false);
  const [speaking, setSpeaking] = useState(true);
  const speakTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;

    const timer = setTimeout(async () => {
      try {
        if (EnforcedBreakService.isBlackout()) return;
        const seenOn = await AsyncStorage.getItem(STORAGE_KEY);
        if (!cancelled && seenOn !== localDateKey()) {
          setVisible(true);
        }
      } catch {
        // If storage fails, staying quiet is safer than nagging on every open.
      }
    }, 900);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (speakTimerRef.current) clearTimeout(speakTimerRef.current);
    };
  }, []);

  // A short mouth animation on open makes the avatar feel present without
  // autoplaying audio in a quiet room.
  useEffect(() => {
    if (!visible) return;
    setSpeaking(true);
    speakTimerRef.current = setTimeout(() => setSpeaking(false), 4200);
    return () => {
      if (speakTimerRef.current) clearTimeout(speakTimerRef.current);
    };
  }, [visible]);

  const close = useCallback(
    (openAssistant: boolean) => {
      setVisible(false);
      void AsyncStorage.setItem(STORAGE_KEY, localDateKey()).catch(() => undefined);
      if (openAssistant) {
        setTimeout(() => router.push('/assistant' as never), 260);
      }
    },
    [router],
  );

  if (!visible) return null;

  const firstName = name.trim().split(/\s+/)[0] || 'there';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => close(false)}
    >
      <Pressable style={styles.backdrop} onPress={() => close(false)}>
        <Pressable
          style={[
            styles.card,
            {
              backgroundColor: glass.fillStrong,
              borderColor: glass.border,
              borderRadius: borderRadius.xl,
              shadowColor: glass.shadowColor,
              shadowOpacity: glass.shadowOpacity,
              shadowRadius: glass.shadowRadius,
              shadowOffset: glass.shadowOffset,
              elevation: 8,
            },
          ]}
          onPress={() => undefined}
        >
          <View style={styles.avatarWrap}>
            <AssistantAvatar speaking={speaking} size={92} colors={colors} />
          </View>

          <View style={[styles.badge, { backgroundColor: colors.primarySoft }]}>
            <View style={[styles.liveDot, { backgroundColor: colors.success }]} />
            <Text style={[styles.badgeText, { color: colors.primary }]}>
              Eye care assistant
            </Text>
          </View>

          <Text style={[styles.title, { color: colors.text, fontSize: fonts.xlarge }]}>
            Hi {firstName}, I&apos;m Aria
          </Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            I can check how your eyes feel, start a guided break, or walk you
            through your screen-time report. What would you like to do?
          </Text>

          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
            onPress={() => close(true)}
            activeOpacity={0.85}
          >
            <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.textOnPrimary} />
            <Text style={[styles.primaryText, { color: colors.textOnPrimary }]}>
              Talk to Aria
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => close(false)}
            activeOpacity={0.7}
          >
            <Text style={[styles.secondaryText, { color: colors.textSecondary }]}>
              Maybe later
            </Text>
          </TouchableOpacity>

          <Text style={[styles.footnote, { color: colors.textSecondary }]}>
            Shown once a day. You can always open Aria from the Home tab.
          </Text>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 12, 16, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 18,
  },
  avatarWrap: {
    marginBottom: 12,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 10,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  title: {
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  body: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 18,
  },
  primaryButton: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 999,
  },
  primaryText: {
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryButton: {
    paddingVertical: 12,
    marginTop: 4,
    minHeight: 44,
    justifyContent: 'center',
  },
  secondaryText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  footnote: {
    fontSize: 10,
    lineHeight: 14,
    textAlign: 'center',
    marginTop: 8,
    opacity: 0.8,
  },
});
