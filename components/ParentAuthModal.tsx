// components/ParentAuthModal.tsx
// Secure single-device parent verification:
// - Full-screen greyed overlay (no escape)
// - Parent enters THEIR password to prove identity
// - Verified via Firebase REST API (no session switch)
// - On success: Firestore doc updated → modal closes → child continues

import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import React, { useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Modal,
    Platform,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { verifyParentOTP } from '../utils/ParentApproval';
import { getGlassTokens } from '../constants/glass';
import { useTheme } from '../hooks/useTheme';

interface ParentAuthModalProps {
  visible: boolean;
  parentEmail: string;       // The email the child typed — parent must match this
  verificationToken: string;
  otp: string;               // The OTP from Firestore (used to mark as approved after auth)
  onSuccess: () => void;
  onCancel: () => void;
}

export default function ParentAuthModal({
  visible,
  parentEmail,
  verificationToken,
  otp,
  onSuccess,
  onCancel,
}: ParentAuthModalProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const { colors, fonts, isDark, isHighContrast } = useTheme();
  const glass = useMemo(
    () => getGlassTokens(isDark, colors, isHighContrast),
    [isDark, colors, isHighContrast],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        overlay: {
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.75)',
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: 20,
        },
        cardWrapper: {
          width: '100%',
          maxWidth: 420,
        },
        card: {
          padding: 28,
          backgroundColor: glass.fillStrong,
          borderRadius: 24,
          borderWidth: 1,
          borderColor: glass.border,
          shadowColor: glass.shadowColor,
          shadowOffset: glass.shadowOffset,
          shadowOpacity: glass.shadowOpacity,
          shadowRadius: glass.shadowRadius,
          elevation: 12,
        },
        iconRow: {
          alignItems: 'center',
          marginBottom: 14,
        },
        iconCircle: {
          width: 72,
          height: 72,
          borderRadius: 36,
          backgroundColor: colors.successSoft,
          justifyContent: 'center',
          alignItems: 'center',
          borderWidth: 1,
          borderColor: glass.border,
        },
        title: {
          fontSize: fonts.xlarge,
          fontWeight: '700',
          color: colors.text,
          textAlign: 'center',
          marginBottom: 8,
        },
        subtitle: {
          fontSize: fonts.small,
          color: colors.textSecondary,
          textAlign: 'center',
          lineHeight: 20,
          marginBottom: 20,
        },
        emailRow: {
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: glass.fillStrong,
          borderRadius: 12,
          padding: 12,
          marginBottom: 18,
          gap: 8,
          borderWidth: 1,
          borderColor: glass.border,
        },
        emailText: {
          flex: 1,
          fontSize: fonts.small,
          color: colors.text,
          fontWeight: '600',
        },
        emailBadge: {
          backgroundColor: colors.success,
          borderRadius: 999,
          paddingHorizontal: 10,
          paddingVertical: 3,
        },
        emailBadgeText: {
          color: colors.textOnPrimary,
          fontSize: fonts.xsmall,
          fontWeight: '700',
        },
        inputLabel: {
          fontSize: fonts.small,
          fontWeight: '600',
          color: colors.text,
          marginBottom: 6,
        },
        inputRow: {
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: glass.fillStrong,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: glass.border,
          marginBottom: 12,
          paddingHorizontal: 14,
          minHeight: 52,
        },
        input: {
          flex: 1,
          paddingVertical: 14,
          fontSize: fonts.medium,
          color: colors.text,
        },
        eyeButton: {
          padding: 10,
          minWidth: 44,
          alignItems: 'center',
        },
        securityNote: {
          fontSize: fonts.xsmall,
          color: colors.textSecondary,
          marginBottom: 20,
          textAlign: 'center',
          lineHeight: 18,
        },
        verifyButton: {
          backgroundColor: colors.success,
          borderRadius: 999,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingVertical: 16,
          marginBottom: 10,
          minHeight: 52,
          elevation: 3,
        },
        verifyText: {
          color: colors.textOnPrimary,
          fontSize: fonts.medium,
          fontWeight: '700',
        },
        cancelButton: {
          paddingVertical: 12,
          minHeight: 44,
          justifyContent: 'center',
          alignItems: 'center',
        },
        cancelText: {
          color: colors.textSecondary,
          fontSize: fonts.small,
        },
      }),
    [colors, fonts, glass],
  );

  const handleVerify = async () => {
    if (!password.trim()) {
      Alert.alert('Required', 'Please enter the parent account password.');
      return;
    }

    setLoading(true);

    try {
      // Step 1: Verify parent credentials via Firebase REST API
      // This does NOT sign in — just verifies the password is correct.
      const apiKey = Constants.expoConfig?.extra?.firebaseApiKey || '';
      const response = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: parentEmail,
            password: password,
            returnSecureToken: false,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || data.error) {
        const errMsg = data.error?.message || 'Invalid password';
        if (errMsg === 'EMAIL_NOT_FOUND') {
          Alert.alert('Error', 'No parent account found with this email. Please register the parent account first.');
        } else if (errMsg === 'INVALID_PASSWORD' || errMsg.startsWith('INVALID_LOGIN_CREDENTIALS')) {
          Alert.alert('Wrong password', 'The password you entered is incorrect. Please try again.');
        } else if (errMsg === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
          Alert.alert('Too many attempts', 'Too many failed attempts. Please wait a few minutes and try again.');
        } else {
          Alert.alert('Verification failed', errMsg);
        }
        setLoading(false);
        return;
      }

      // Step 2: Credentials verified — now approve the Firestore verification doc
      const result = await verifyParentOTP(verificationToken, otp);

      if (!result.ok) {
        Alert.alert('Approval error', result.message || 'Failed to approve registration.');
        setLoading(false);
        return;
      }

      // Success!
      setPassword('');
      setLoading(false);
      onSuccess();

    } catch (err: any) {
      console.error('ParentAuthModal error:', err);
      Alert.alert('Error', err.message || 'Verification failed. Please try again.');
      setLoading(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent>
      {/* Full-screen dark overlay — blocks all interaction behind it */}
      <View style={styles.overlay}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.cardWrapper}
        >
          <View style={styles.card}>
            {/* Header */}
            <View style={styles.iconRow}>
              <View style={styles.iconCircle}>
                <Ionicons name="shield-checkmark" size={36} color={colors.success} />
              </View>
            </View>

            <Text style={styles.title}>Parent verification</Text>
            <Text style={styles.subtitle}>
              To register this child account, a parent must confirm their identity.
            </Text>

            {/* Parent email — read only */}
            <View style={styles.emailRow}>
              <Ionicons name="person-circle-outline" size={20} color={colors.textSecondary} />
              <Text style={styles.emailText}>{parentEmail}</Text>
              <View style={styles.emailBadge}>
                <Text style={styles.emailBadgeText}>Parent</Text>
              </View>
            </View>

            {/* Password input */}
            <Text style={styles.inputLabel}>Parent account password</Text>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                placeholder="Enter parent password"
                placeholderTextColor={colors.textSecondary}
                secureTextEntry={!showPassword}
                value={password}
                onChangeText={setPassword}
                autoCapitalize="none"
                editable={!loading}
              />
              <TouchableOpacity
                onPress={() => setShowPassword(v => !v)}
                style={styles.eyeButton}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={22}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>
            </View>

            <Text style={styles.securityNote}>
              Your password is verified directly with Firebase and is never stored.
            </Text>

            {/* Buttons */}
            <TouchableOpacity
              style={[styles.verifyButton, loading && { opacity: 0.7 }]}
              onPress={handleVerify}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={colors.textOnPrimary} />
              ) : (
                <>
                  <Ionicons name="checkmark-circle" size={20} color={colors.textOnPrimary} />
                  <Text style={styles.verifyText}>Verify and approve</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelButton}
              onPress={() => {
                setPassword('');
                onCancel();
              }}
              disabled={loading}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}
