import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Image, StyleSheet, View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../../firebase/firebaseConfig';
import { AmbientBackdrop, GlassSurface } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';

/**
 * Splash / bootstrap screen.
 *
 * Auth is the only gate now. Face verification is optional and is no longer
 * part of the launch path, so a valid session goes straight to the dashboard.
 */
export default function SplashScreen() {
  const router = useRouter();
  const { colors, fonts, isDark, isHighContrast } = useTheme();
  const loadingAnim = useRef(new Animated.Value(0)).current;

  const glass = useMemo(
    () => getGlassTokens(isDark, colors, isHighContrast),
    [isDark, colors, isHighContrast],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors.background,
        },
        logoSection: {
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
        },
        logoImage: {
          width: 120,
          height: 120,
          marginBottom: 20,
        },
        appName: {
          fontSize: fonts.huge,
          fontWeight: '800',
          color: colors.text,
          textAlign: 'center',
        },
        tagline: {
          fontSize: fonts.medium,
          color: colors.textSecondary,
          textAlign: 'center',
          marginTop: 8,
        },
        loadingSection: {
          width: '100%',
          paddingHorizontal: 40,
          paddingBottom: 56,
          alignItems: 'center',
        },
        loadingText: {
          color: colors.textSecondary,
          fontSize: fonts.small,
          marginBottom: 14,
        },
        loadingBarContainer: {
          width: '100%',
          maxWidth: 250,
          height: 8,
          backgroundColor: glass.fillStrong,
          borderRadius: 999,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: glass.border,
        },
        loadingBarFill: {
          height: '100%',
          backgroundColor: colors.primary,
          borderRadius: 999,
        },
      }),
    [colors, fonts, glass],
  );

  useEffect(() => {
    let hasNavigated = false;

    Animated.timing(loadingAnim, {
      toValue: 1,
      duration: 1200,
      useNativeDriver: false,
    }).start();

    const navigate = (path: '/(tabs)/Main' | '/(auth)/Login') => {
      if (hasNavigated) return;
      hasNavigated = true;
      router.replace(path);
    };

    // If Firebase already restored the session, skip the listener delay.
    if (auth.currentUser) {
      const timer = setTimeout(() => navigate('/(tabs)/Main'), 900);
      return () => clearTimeout(timer);
    }

    const unsubscribe = onAuthStateChanged(auth, user => {
      navigate(user ? '/(tabs)/Main' : '/(auth)/Login');
    });

    const timeoutId = setTimeout(() => navigate('/(auth)/Login'), 4000);

    return () => {
      clearTimeout(timeoutId);
      unsubscribe();
    };
  }, [loadingAnim, router]);

  const loadingBarWidth = loadingAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={styles.container}>
      <AmbientBackdrop />
      <View style={styles.logoSection}>
        <Image
          source={require('../../assets/logo.png')}
          style={styles.logoImage}
          resizeMode="contain"
        />
        <Text style={styles.appName}>VisionGuard</Text>
        <Text style={styles.tagline}>Your eye health companion</Text>
      </View>

      <View style={styles.loadingSection}>
        <Text style={styles.loadingText}>Preparing your dashboard…</Text>
        <GlassSurface variant="pill" blur={false} style={styles.loadingBarContainer} contentStyle={{ flex: 1 }}>
          <Animated.View style={[styles.loadingBarFill, { width: loadingBarWidth }]} />
        </GlassSurface>
      </View>
    </View>
  );
}
