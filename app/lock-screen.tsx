import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, BackHandler, AppState } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../hooks/useTheme';
import { auth, db } from '../firebase/firebaseConfig';
import { doc, onSnapshot } from 'firebase/firestore';
import { router } from 'expo-router';

export default function LockScreen() {
  const { colors } = useTheme();
  const [isLocked, setIsLocked] = useState(true);
  const [breakTimer, setBreakTimer] = useState<number>(20); // 20-second eye relaxation counter

  useEffect(() => {
    // 20-second relaxation timer countdown
    const timer = setInterval(() => {
      setBreakTimer((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // 1. Disable hardware back button
    const backAction = () => {
      return true; // Return true prevents default behavior
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);

    // 2. Listen to Firestore for unlock
    let unsubscribe = () => {};
    const user = auth.currentUser;
    
    if (user) {
      const userRef = doc(db, 'user', user.uid);
      unsubscribe = onSnapshot(userRef, (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (!data.isLocked) {
            console.log('🔓 Device unlocked by parent!');
            setIsLocked(false);
            router.replace('/(tabs)/Main' as any);
          }
        }
      });
    } else {
      router.replace('/(auth)/Login' as any);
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
          <Ionicons name="eye-off-outline" size={80} color="#6366F1" />
        </View>
        <Text style={styles.title}>20-20-20 Eye Rest</Text>
        
        <View style={styles.timerBadge}>
          <Text style={styles.timerNumber}>{breakTimer}s</Text>
          <Text style={styles.timerLabel}>RELAXATION TIME</Text>
        </View>

        <Text style={styles.subtitle}>
          Look at an object at least 20 feet away to relax your ciliary eye muscles.
        </Text>

        <View style={styles.lockNotice}>
          <Ionicons name="lock-closed" size={16} color="#8A9BA8" />
          <Text style={styles.lockNoticeText}>
            Protected Session — Device unlock controlled by Parental Oversight.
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
  timerBadge: {
    backgroundColor: 'rgba(6, 182, 212, 0.15)',
    borderWidth: 1.5,
    borderColor: '#06B6D4',
    paddingVertical: 12,
    paddingHorizontal: 28,
    borderRadius: 20,
    alignItems: 'center',
    marginBottom: 20,
  },
  timerNumber: {
    fontSize: 36,
    fontWeight: '800',
    color: '#06B6D4',
  },
  timerLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#8A9BA8',
    letterSpacing: 1,
    marginTop: 2,
  },
  subtitle: {
    fontSize: 16,
    color: '#CBD5E1',
    textAlign: 'center',
    lineHeight: 24,
    marginBottom: 28,
  },
  lockNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  lockNoticeText: {
    color: '#8A9BA8',
    fontSize: 12,
    flexShrink: 1,
  },
});
