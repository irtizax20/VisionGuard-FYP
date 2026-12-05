import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../hooks/useTheme';
import { auth, db } from '../firebase/firebaseConfig';
import { doc, onSnapshot } from 'firebase/firestore';
import { router } from 'expo-router';

/**
 * In-app guardian lock. The native ScreenTimeService shows the same lock over
 * other apps and blocks the rest of the device, so leaving this screen does not
 * bypass it. Only the parent clearing `isLocked` (or the daily limit) unlocks.
 */
export default function LockScreen() {
  const { colors } = useTheme();
  const [isLocked, setIsLocked] = useState(true);

  useEffect(() => {
    // Disable the hardware back button.
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => true);

    let unsubscribe = () => {};
    const user = auth.currentUser;

    if (user) {
      const userRef = doc(db, 'user', user.uid);
      unsubscribe = onSnapshot(userRef, docSnap => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (!data.isLocked) {
            console.log('🔓 Device unlocked by parent');
            setIsLocked(false);
            router.replace('/(tabs)/Main' as never);
          }
        }
      });
    } else {
      router.replace('/(auth)/Login' as never);
    }

    return () => {
      backHandler.remove();
      unsubscribe();
    };
  }, []);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: '#0B0F1A' }]}>
      <View style={styles.content}>
        <View style={styles.iconCircle}>
          <Ionicons name="lock-closed" size={72} color="#6366F1" />
        </View>

        <Text style={styles.title}>Screen locked by parent</Text>

        <Text style={styles.subtitle}>
          {isLocked
            ? 'A parent or guardian has paused this device. Ask them to unlock it from the VisionGuard parent dashboard.'
            : 'Unlocked. Opening VisionGuard…'}
        </Text>

        <View style={styles.notice}>
          <Ionicons name="shield-checkmark" size={16} color="#8A9BA8" />
          <Text style={styles.noticeText}>
            Protected session · Unlock is controlled by parental oversight.
          </Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    padding: 30,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 400,
  },
  iconCircle: {
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: 'rgba(99, 102, 241, 0.12)',
    borderWidth: 2,
    borderColor: '#6366F1',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 16,
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 16,
    color: '#CBD5E1',
    textAlign: 'center',
    lineHeight: 24,
    marginBottom: 28,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  noticeText: {
    color: '#8A9BA8',
    fontSize: 12,
    flexShrink: 1,
  },
});
