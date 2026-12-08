import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebase/firebaseConfig';
import registrationService from '../../services/RegistrationService';
import { Ionicons } from '@expo/vector-icons';
import { AmbientBackdrop, GlassSurface } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';

/**
 * Optional hand-off screen for child signups. When the parent approves, the
 * account is created directly — no face capture step.
 */
export default function WaitParentApprovalScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { token, name, email, password, dateOfBirth, category, parentEmail } = params as any;
  const [status, setStatus] = useState<'pending' | 'approved' | 'creating' | 'expired' | 'invalid'>('pending');
  const [loading, setLoading] = useState(true);
  const creatingRef = useRef(false);

  const { colors, fonts, isDark, isHighContrast } = useTheme();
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
          padding: 20,
          backgroundColor: colors.background,
        },
        card: {
          width: '100%',
          maxWidth: 420,
          alignItems: 'center',
        },
        iconCircle: {
          width: 84,
          height: 84,
          borderRadius: 42,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: glass.fillStrong,
          borderWidth: 1,
          borderColor: glass.border,
        },
        title: {
          fontSize: fonts.xlarge,
          fontWeight: '700',
          color: colors.text,
          marginTop: 16,
          textAlign: 'center',
        },
        subtitle: {
          fontSize: fonts.medium,
          color: colors.textSecondary,
          marginTop: 8,
          textAlign: 'center',
        },
        email: {
          fontSize: fonts.medium,
          color: colors.primary,
          marginTop: 4,
          fontWeight: '600',
          textAlign: 'center',
        },
        status: {
          fontSize: fonts.medium,
          color: colors.textSecondary,
          marginTop: 16,
          textAlign: 'center',
          lineHeight: 22,
        },
        actions: {
          marginTop: 24,
          width: '100%',
          flexDirection: 'row',
          justifyContent: 'center',
        },
        secondaryButton: {
          minHeight: 48,
          justifyContent: 'center',
          paddingVertical: 12,
          paddingHorizontal: 24,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: glass.border,
          backgroundColor: glass.fillStrong,
        },
        secondaryText: { color: colors.primary, fontWeight: '700', fontSize: fonts.medium },
      }),
    [colors, fonts, glass],
  );

  useEffect(() => {
    if (!token) {
      setStatus('invalid');
      setLoading(false);
      return;
    }

    const unsub = onSnapshot(doc(db, 'parent_verifications', token as string), async (snap) => {
      setLoading(false);
      if (!snap.exists()) {
        setStatus('invalid');
        return;
      }

      const data = snap.data() as any;
      if (data.status === 'expired') {
        setStatus('expired');
        return;
      }

      if (['approved', 'verified'].includes(data.status)) {
        setStatus('approved');
        if (creatingRef.current) return;
        creatingRef.current = true;
        setStatus('creating');

        try {
          const result = await registrationService.registerAccount({
            name,
            email,
            password,
            dateOfBirth,
            category,
            parentEmail,
            token,
          });
          Alert.alert(
            'Account created',
            `A verification email has been sent to ${result.email}. Verify it before signing in.`,
            [{ text: 'Go to sign in', onPress: () => router.replace('/(auth)/Login') }],
            { cancelable: false },
          );
        } catch (error) {
          creatingRef.current = false;
          setStatus('pending');
          Alert.alert(
            'Could not create account',
            error instanceof Error ? error.message : 'Please try again.',
          );
        }
      } else {
        setStatus('pending');
      }
    }, (err) => {
      setLoading(false);
      Alert.alert('Error', err?.message || 'Failed to listen for approval');
    });

    return () => unsub();
  }, [token, name, email, password, dateOfBirth, category, parentEmail, router]);

  return (
    <View style={styles.container}>
      <AmbientBackdrop />
      <GlassSurface variant="card" blur={false} style={styles.card} contentStyle={{ padding: 24 }}>
        <View style={styles.iconCircle}>
          <Ionicons name="mail" size={40} color={colors.primary} />
        </View>
        <Text style={styles.title}>Waiting for parent approval</Text>
        <Text style={styles.subtitle}>We sent an approval link to:</Text>
        <Text style={styles.email}>{parentEmail}</Text>
        {loading || status === 'creating' ? (
          <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 16 }} />
        ) : (
          <Text style={styles.status}>
            {status === 'pending' && 'Pending approval…'}
            {status === 'approved' && 'Approved! Creating your account…'}
            {status === 'expired' && 'The approval link has expired. Please go back and try again.'}
            {status === 'invalid' && 'Invalid approval request. Please go back and try again.'}
          </Text>
        )}

        <View style={styles.actions}>
          <TouchableOpacity style={styles.secondaryButton} onPress={() => router.replace('/(auth)/signup')}>
            <Text style={styles.secondaryText}>Go back</Text>
          </TouchableOpacity>
        </View>
      </GlassSurface>
    </View>
  );
}
