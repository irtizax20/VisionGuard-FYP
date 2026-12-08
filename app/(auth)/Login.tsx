import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Dimensions, Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { sendEmailVerification, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { auth, db } from '../../firebase/firebaseConfig';
import Logger from '../../utils/logger';
import { createSecureErrorMessage, isStrongPassword, loginRateLimiter, sanitizeInput, validateEmail } from '../../utils/securityUtils';
import { AmbientBackdrop } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';

const { width, height } = Dimensions.get('window');


export default function AuthScreen() {
  const router = useRouter();
  const { colors, fonts, isDark, isHighContrast } = useTheme();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const glass = useMemo(
    () => getGlassTokens(isDark, colors, isHighContrast),
    [isDark, colors, isHighContrast],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        scrollContainer: {
          flexGrow: 1,
        },
        container: {
          paddingHorizontal: width * 0.06,
          paddingBottom: height * 0.05,
          paddingTop: height * 0.02,
        },

        // Header section
        headerSection: {
          alignItems: 'center',
          marginBottom: height * 0.05,
          marginTop: height * 0.12,
        },
        logoContainer: {
          marginBottom: 30,
        },
        logoCircle: {
          width: 110,
          height: 110,
          borderRadius: 55,
          backgroundColor: colors.primary,
          justifyContent: 'center',
          alignItems: 'center',
          shadowColor: glass.shadowColor,
          shadowOffset: glass.shadowOffset,
          shadowOpacity: glass.shadowOpacity,
          shadowRadius: glass.shadowRadius,
          elevation: 8,
          overflow: 'hidden',
        },
        logoImage: {
          width: 85,
          height: 85,
          borderRadius: 42.5,
        },
        title: {
          fontSize: fonts.xxlarge,
          fontWeight: '700',
          color: colors.text,
          textAlign: 'center',
          marginBottom: 8,
        },
        subtitle: {
          fontSize: fonts.medium,
          color: colors.textSecondary,
          textAlign: 'center',
          lineHeight: 24,
          marginTop: 4,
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
          marginBottom: 16,
          paddingHorizontal: 16,
          paddingVertical: 4,
          minHeight: 52,
        },
        inputIcon: {
          marginRight: 12,
        },
        eyeIcon: {
          padding: 10,
          marginLeft: 4,
        },
        input: {
          flex: 1,
          height: 52,
          fontSize: fonts.medium,
          color: colors.text,
          fontWeight: '400',
        },
        passwordHint: {
          fontSize: fonts.small,
          color: colors.error,
          marginTop: -6,
          marginBottom: 12,
          marginLeft: 8,
          marginRight: 8,
          lineHeight: 18,
        },
        primaryButton: {
          flexDirection: 'row',
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors.primary,
          borderRadius: 999,
          paddingVertical: 16,
          marginTop: 12,
          minHeight: 52,
          shadowColor: glass.shadowColor,
          shadowOffset: glass.shadowOffset,
          shadowOpacity: glass.shadowOpacity,
          shadowRadius: glass.shadowRadius,
          elevation: 5,
        },
        disabledButton: {
          opacity: 0.6,
        },
        primaryButtonText: {
          color: colors.textOnPrimary,
          fontSize: fonts.medium,
          fontWeight: '700',
          marginRight: 8,
        },
        buttonIcon: {
          marginLeft: 4,
        },
        forgotButton: {
          alignSelf: 'center',
          marginTop: 16,
          paddingVertical: 10,
          minHeight: 44,
          justifyContent: 'center',
        },
        forgotText: {
          fontSize: fonts.small,
          color: colors.primary,
          fontWeight: '600',
        },

        // Footer
        socialSection: {
          width: '100%',
          marginTop: height * 0.04,
        },
        signupContainer: {
          flexDirection: 'row',
          justifyContent: 'center',
          alignItems: 'center',
        },
        signupText: {
          fontSize: fonts.small,
          color: colors.textSecondary,
        },
        signupLink: {
          fontSize: fonts.small,
          color: colors.primary,
          fontWeight: '700',
        },
        errorContainer: {
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: colors.errorSoft,
          padding: 12,
          borderRadius: 12,
          marginTop: 4,
          marginBottom: 14,
          borderWidth: 1,
          borderColor: colors.error,
        },
        errorText: {
          color: colors.error,
          fontSize: fonts.small,
          marginLeft: 8,
          flex: 1,
          fontWeight: '500',
          lineHeight: 18,
        },
      }),
    [colors, fonts, glass],
  );

  const checkPasswordStrength = (pw: string) => isStrongPassword(pw);

  // Validate Gmail address
  const validateGmailAddress = (emailAddress: string): { valid: boolean; error?: string } => {
    const trimmedEmail = emailAddress.trim().toLowerCase();

    // Check if it's a Gmail address
    if (!trimmedEmail.endsWith('@gmail.com')) {
      return { valid: false, error: 'Only Gmail addresses are allowed. Please use your Gmail account.' };
    }

    return { valid: true };
  };

  // Find user profile in user collection
  const findUserProfile = async (uid: string, userEmail: string) => {
    const emailLower = (userEmail || '').toLowerCase();

    // Try by document id (uid)
    try {
      const ref = doc(db, 'user', uid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data: any = snap.data();
        return { found: true as const, data };
      }
    } catch (error) {
      console.error('Error fetching user by uid:', error);
    }

    // Fallback: try by emailLower
    if (emailLower) {
      try {
        const q = query(collection(db, 'user'), where('emailLower', '==', emailLower));
        const qs = await getDocs(q);
        if (!qs.empty) {
          const data: any = qs.docs[0].data();
          return { found: true as const, data };
        }
      } catch (error) {
        console.error('Error fetching user by email:', error);
      }
    }

    return { found: false as const };
  };

  const handleLogin = async () => {
    setErrorMessage(null); // Clear previous errors
    // Sanitize inputs
    const sanitizedEmail = sanitizeInput(email).toLowerCase();
    const sanitizedPassword = password; // Don't sanitize password

    // Validate inputs
    if (!sanitizedEmail.trim() || !sanitizedPassword.trim()) {
      setErrorMessage('Please enter both email and password.');
      return;
    }

    // Validate email format
    if (!validateEmail(sanitizedEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    // Validate Gmail address
    const gmailValidation = validateGmailAddress(sanitizedEmail);
    if (!gmailValidation.valid) {
      setErrorMessage(gmailValidation.error || 'Invalid Gmail address.');
      return;
    }

    // Check rate limiting
    if (!loginRateLimiter.isAllowed(sanitizedEmail)) {
      const timeRemaining = loginRateLimiter.getTimeUntilReset(sanitizedEmail);
      Logger.warn(`Login rate limit exceeded for ${sanitizedEmail}`, 'Login');
      setErrorMessage(`Too many attempts. Please wait ${timeRemaining} seconds before trying again.`);
      return;
    }

    setIsLoading(true);
    try {
      Logger.info('Login attempt started', 'Login', { email: sanitizedEmail });

      const userCredential = await signInWithEmailAndPassword(auth, sanitizedEmail, sanitizedPassword);
      const user = userCredential.user;

      if (!user.emailVerified) {
        Logger.warn('Email not verified', 'Login', { email: sanitizedEmail });

        try {
          const { sendEmailVerification } = require('firebase/auth');
          await sendEmailVerification(user);
          setErrorMessage('Your email is not verified. We just sent a fresh verification link to your inbox. Please check your spam folder too.');
        } catch (e) {
          setErrorMessage('Your email is not verified. Please verify your email first to continue.');
        }

        // Sign out user if email not verified
        await auth.signOut();
        return;
      }

      // Check profile existence in user collection
      const profile = await findUserProfile(user.uid, user.email || sanitizedEmail);
      if (!profile.found) {
        Logger.error('Profile not found after login', 'Login', { uid: user.uid });
        setErrorMessage('Your account profile could not be found. Please contact support.');
        await auth.signOut();
        return;
      }

      // Reset rate limiter on successful login
      loginRateLimiter.reset(sanitizedEmail);
      Logger.info('Login successful', 'Login', { email: sanitizedEmail, category: profile.data?.category });

      // Go straight to the app. Face verification is no longer part of the
      // sign-in flow: it was slow and failed in low light, and it is not a
      // security boundary (the account is protected by Firebase Auth).
      router.replace('/(tabs)/Main');

    } catch (error) {
      Logger.error('Login failed', 'Login', error);

      // Use secure error messages that don't leak information
      const userMessage = createSecureErrorMessage(error, 'Login');
      setErrorMessage(userMessage);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <AmbientBackdrop />
      <ScrollView
        contentContainerStyle={styles.scrollContainer}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.container}>
          {/* Header section */}
          <View style={styles.headerSection}>
            <View style={styles.logoContainer}>
              <View style={styles.logoCircle}>
                <Image
                  source={require('../../assets/logo.png')}
                  style={styles.logoImage}
                  resizeMode="contain"
                />
              </View>
            </View>
            <Text style={styles.title}>Welcome back</Text>
            <Text style={styles.subtitle}>Sign in to keep your eyes healthy with VisionGuard</Text>
          </View>

          {/* Form section */}
          <View style={styles.formSection}>
            <View style={styles.inputContainer}>
              <Ionicons name="mail-outline" size={20} color={colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                placeholder="Enter your email"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
                keyboardType="email-address"
                onChangeText={setEmail}
                value={email}
              />
            </View>

            <View style={styles.inputContainer}>
              <Ionicons name="lock-closed-outline" size={20} color={colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                placeholder="Enter your password"
                placeholderTextColor={colors.textSecondary}
                secureTextEntry={!showPassword}
                onChangeText={setPassword}
                value={password}
              />
              <TouchableOpacity
                onPress={() => setShowPassword(!showPassword)}
                style={styles.eyeIcon}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                <Ionicons
                  name={showPassword ? 'eye-outline' : 'eye-off-outline'}
                  size={20}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>
            </View>
            {password.length > 0 && !checkPasswordStrength(password) && (
              <Text style={styles.passwordHint}>
                Use uppercase, lowercase, a number and a special character (at least 8 characters).
              </Text>
            )}

            {/* Error message */}
            {errorMessage && (
              <View style={styles.errorContainer}>
                <Ionicons name="alert-circle" size={20} color={colors.error} />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.primaryButton, isLoading && styles.disabledButton]}
              onPress={handleLogin}
              disabled={isLoading}
              activeOpacity={0.85}
            >
              {isLoading ? (
                <>
                  <ActivityIndicator size="small" color={colors.textOnPrimary} />
                  <Text style={[styles.primaryButtonText, { marginLeft: 8 }]}>Signing in…</Text>
                </>
              ) : (
                <>
                  <Text style={styles.primaryButtonText}>Log in</Text>
                  <Ionicons name="arrow-forward" size={20} color={colors.textOnPrimary} style={styles.buttonIcon} />
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.forgotButton}
              onPress={() => router.push('/forgetPassword')}
            >
              <Text style={styles.forgotText}>Forgot your password?</Text>
            </TouchableOpacity>
          </View>

          {/* Footer */}
          <View style={styles.socialSection}>
            <View style={styles.signupContainer}>
              <Text style={styles.signupText}>Don&apos;t have an account? </Text>
              <TouchableOpacity onPress={() => router.push('/signup')}>
                <Text style={styles.signupLink}>Sign up</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
