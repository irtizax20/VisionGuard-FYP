import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { sendPasswordResetEmail } from 'firebase/auth';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  StyleSheet,
  Text,
  TextInput,
  View,
  TouchableOpacity,
  KeyboardAvoidingView,
  TouchableWithoutFeedback,
  Platform,
  Keyboard,
  Dimensions,
} from 'react-native';
import { auth } from '../../firebase/firebaseConfig';
import { AmbientBackdrop } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';

const { width, height } = Dimensions.get('window');

// Forgot password screen
export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const router = useRouter();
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
          paddingHorizontal: width * 0.05,
          paddingBottom: height * 0.05,
          backgroundColor: colors.background,
        },

        // Header section
        headerSection: {
          alignItems: 'center',
          marginBottom: height * 0.04,
          marginTop: height * 0.08,
        },
        backButton: {
          position: 'absolute',
          top: 0,
          left: 0,
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 44,
          paddingHorizontal: 4,
        },
        backText: {
          fontSize: fonts.medium,
          color: colors.text,
          marginLeft: 5,
        },
        logoContainer: {
          marginBottom: 20,
        },
        logoCircle: {
          width: 80,
          height: 80,
          borderRadius: 40,
          backgroundColor: colors.primary,
          justifyContent: 'center',
          alignItems: 'center',
          shadowColor: glass.shadowColor,
          shadowOffset: glass.shadowOffset,
          shadowOpacity: glass.shadowOpacity,
          shadowRadius: glass.shadowRadius,
          elevation: 5,
        },
        title: {
          fontSize: fonts.xxlarge,
          fontWeight: '700',
          color: colors.text,
          textAlign: 'center',
        },
        subtitle: {
          fontSize: fonts.medium,
          color: colors.textSecondary,
          textAlign: 'center',
          marginTop: 8,
          lineHeight: 22,
        },

        // Form section
        formSection: {
          width: '100%',
          backgroundColor: glass.fill,
          borderRadius: 24,
          borderWidth: 1,
          borderColor: glass.border,
          padding: 18,
        },
        inputContainer: {
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: glass.fillStrong,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: glass.border,
          marginBottom: 20,
          paddingHorizontal: 15,
          minHeight: 52,
        },
        inputIcon: {
          marginRight: 10,
        },
        input: {
          flex: 1,
          height: 50,
          fontSize: fonts.medium,
          color: colors.text,
        },
        resetButton: {
          flexDirection: 'row',
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors.primary,
          borderRadius: 999,
          paddingVertical: 15,
          marginTop: 6,
          minHeight: 52,
          shadowColor: glass.shadowColor,
          shadowOffset: glass.shadowOffset,
          shadowOpacity: glass.shadowOpacity,
          shadowRadius: glass.shadowRadius,
          elevation: 5,
        },
        resetButtonText: {
          color: colors.textOnPrimary,
          fontSize: fonts.medium,
          fontWeight: '700',
          marginRight: 10,
        },
        buttonIcon: {
          marginLeft: 5,
        },
        loginContainer: {
          flexDirection: 'row',
          justifyContent: 'center',
          alignItems: 'center',
          marginTop: 20,
        },
        loginText: {
          fontSize: fonts.small,
          color: colors.textSecondary,
        },
        loginLink: {
          fontSize: fonts.small,
          color: colors.primary,
          fontWeight: '700',
        },
      }),
    [colors, fonts, glass],
  );

  const handleReset = async () => {
    if (!email) {
      Alert.alert('Error', 'Please enter your email.');
      return;
    }

    try {
      await sendPasswordResetEmail(auth, email);
      Alert.alert('Success', 'Password reset link sent to your email.');
      setEmail('');
    } catch (error) {
      if (error instanceof Error) {
        Alert.alert('Error', error.message);
      } else {
        Alert.alert('Error', 'An unexpected error occurred.');
      }
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={80}
    >
      <AmbientBackdrop />
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <View style={styles.container}>
          {/* Header section */}
          <View style={styles.headerSection}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.replace('/(auth)/Login')}
            >
              <Ionicons name="arrow-back" size={24} color={colors.text} />
              <Text style={styles.backText}>Back</Text>
            </TouchableOpacity>

            <View style={styles.logoContainer}>
              <View style={styles.logoCircle}>
                <Ionicons name="lock-closed" size={40} color={colors.textOnPrimary} />
              </View>
            </View>
            <Text style={styles.title}>Forgot password?</Text>
            <Text style={styles.subtitle}>Enter your email and we&apos;ll send you a reset link.</Text>
          </View>

          {/* Form section */}
          <View style={styles.formSection}>
            <View style={styles.inputContainer}>
              <Ionicons name="mail-outline" size={20} color={colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                placeholder="Enter your registered email"
                placeholderTextColor={colors.textSecondary}
                onChangeText={setEmail}
                value={email}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>

            <TouchableOpacity style={styles.resetButton} onPress={handleReset} activeOpacity={0.85}>
              <Text style={styles.resetButtonText}>Send reset link</Text>
              <Ionicons name="arrow-forward" size={20} color={colors.textOnPrimary} style={styles.buttonIcon} />
            </TouchableOpacity>

            <View style={styles.loginContainer}>
              <Text style={styles.loginText}>Remember your password? </Text>
              <TouchableOpacity onPress={() => router.push('/Login')}>
                <Text style={styles.loginLink}>Sign in</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
  );
}
