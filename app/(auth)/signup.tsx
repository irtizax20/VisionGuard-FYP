import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { fetchSignInMethodsForEmail } from 'firebase/auth';
import { collection, doc, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import React, { useEffect, useState } from 'react';
import ParentAuthModal from '../../components/ParentAuthModal';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { auth, db } from '../../firebase/firebaseConfig';
import registrationService from '../../services/RegistrationService';
// import { validateParentEmail } from '../../utils/ParentVerification';
import { DateOfBirthPicker } from '../../components/ui/DateOfBirthPicker';
import { AmbientBackdrop } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';
// Sign Up Screen Component
const { width, height } = Dimensions.get('window');



export default function SignUpScreen() {
  const { colors, fonts, isDark, isHighContrast } = useTheme();
  const glass = React.useMemo(
    () => getGlassTokens(isDark, colors, isHighContrast),
    [isDark, colors, isHighContrast],
  );
  const styles = React.useMemo(() => createStyles(colors, fonts, glass), [colors, fonts, glass]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [category, setCategory] = useState('adult');
  const [parentEmail, setParentEmail] = useState('');

  // Parent verification states
  const [verificationToken, setVerificationToken] = useState<string | null>(null);
  const [verificationStatus, setVerificationStatus] = useState<'none' | 'sending' | 'pending' | 'verified'>('none');
  const [isListening, setIsListening] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [parentOtpInput, setParentOtpInput] = useState('');
  const [generatedOtpCode, setGeneratedOtpCode] = useState<string | null>(null);
  const [showParentAuthModal, setShowParentAuthModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const router = useRouter();

  // Enable parent approval flow for child signups
  const PARENT_APPROVAL_ENABLED = true;

  // Real-time listener for parent verification status
  useEffect(() => {
    if (!verificationToken || !isListening) return;

    console.log('👂 Starting real-time listener for verification token:', verificationToken);

    const unsubscribe = onSnapshot(
      doc(db, 'parent_verifications', verificationToken),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          console.log('📡 Verification status update:', data.status);

          if (data.status === 'verified') {
            setVerificationStatus('verified');
            setIsListening(false);
            Alert.alert(
              'Parent verified',
              'Your parent has approved your registration. You can now create your account.',
              [{ text: 'Great!' }]
            );
          } else if (data.status === 'expired') {
            setVerificationStatus('none');
            setIsListening(false);
            Alert.alert(
              'Verification expired',
              'The verification link has expired. Please send a new verification request.',
              [{ text: 'OK' }]
            );
          }
        }
      },
      (error) => {
        console.error('❌ Firestore listener error:', error);
        setIsListening(false);
      }
    );

    return () => {
      console.log('🛑 Cleaning up verification listener');
      unsubscribe();
    };
  }, [verificationToken, isListening]);

  // Calculate age from date of birth
  const calculateAge = (birthDate: string): number => {
    const today = new Date();
    const birth = new Date(birthDate);
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();

    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    return age;
  };

  // Validate Gmail address
  const validateGmailAddress = (emailAddress: string): { valid: boolean; error?: string } => {
    const trimmedEmail = emailAddress.trim().toLowerCase();

    // Check if it's a Gmail address
    if (!trimmedEmail.endsWith('@gmail.com')) {
      return { valid: false, error: 'Only Gmail addresses are allowed. Please use your Gmail account.' };
    }

    return { valid: true };
  };

  // Auto-set category based on age (child <16, adult 16-40, old >40)
  const handleDateOfBirthChange = (date: string) => {
    setDateOfBirth(date);
    if (date) {
      const age = calculateAge(date);
      if (age < 16) {
        setCategory('child');
      } else if (age >= 16 && age <= 40) {
        setCategory('adult');
      } else {
        setCategory('old');
      }
    }
  };

  const isStrongPassword = (pw: string) => {
    // Must contain: lowercase, uppercase, digit, special character; 6-15 chars
    const hasLowercase = /[a-z]/.test(pw);
    const hasUppercase = /[A-Z]/.test(pw);
    const hasNumber = /\d/.test(pw);
    const hasSpecial = /[^A-Za-z0-9]/.test(pw);
    const isValidLength = pw.length >= 6 && pw.length <= 15;

    return hasLowercase && hasUppercase && hasNumber && hasSpecial && isValidLength;
  };

  // Check if email already exists in Firestore or Firebase Auth
  const checkDuplicateEmail = async (emailAddress: string): Promise<boolean> => {
    const emailLower = emailAddress.trim().toLowerCase();
    try {
      const q = query(collection(db, 'user'), where('emailLower', '==', emailLower));
      const snap = await getDocs(q);
      if (!snap.empty) return true;

      const qExact = query(collection(db, 'user'), where('email', '==', emailAddress.trim()));
      const snapExact = await getDocs(qExact);
      if (!snapExact.empty) return true;
    } catch (e) {
      console.warn('Firestore duplicate email check warning:', e);
    }

    try {
      const methods = await fetchSignInMethodsForEmail(auth, emailLower);
      if (methods.length > 0) return true;
    } catch {
      // Email enumeration protection may throw; handled by createUserWithEmailAndPassword
    }
    return false;
  };

  // Handle Send Verification button
  const handleSendVerification = async () => {
    try {
      // Validate all required fields first
      if (!name.trim() || !email.trim() || !password || !confirmPassword || !dateOfBirth) {
        Alert.alert('Missing Information', 'Please fill all required fields before verifying parent email.');
        return;
      }

      // Block under-5 or invalid ages
      const userAge = calculateAge(dateOfBirth);
      if (isNaN(userAge) || userAge < 5 || userAge > 120) {
        Alert.alert('Age Restriction', 'Users must be between 5 and 120 years old to sign up.');
        return;
      }

      // Validate Gmail
      const gmailValidation = validateGmailAddress(email);
      if (!gmailValidation.valid) {
        Alert.alert('Invalid Email', gmailValidation.error || 'Please enter a valid Gmail address.');
        return;
      }

      // Prevent duplicate account signup
      const isDuplicate = await checkDuplicateEmail(email);
      if (isDuplicate) {
        Alert.alert('Account Already Exists', 'An account with this Gmail address is already registered. Please sign in instead.');
        return;
      }

      // Validate password match
      if (password !== confirmPassword) {
        Alert.alert('Password Mismatch', 'Passwords do not match.');
        return;
      }

      // Validate password strength
      if (!isStrongPassword(password)) {
        Alert.alert(
          'Weak Password',
          'Password must include:\n• 1 uppercase letter\n• 1 lowercase letter\n• 1 number\n• 1 special character\n• Length between 6-15 characters'
        );
        return;
      }

      if (!parentEmail.trim()) {
        Alert.alert('Missing Info', 'Please enter your parent\'s email address.');
        return;
      }

      const parentGmailValidation = validateGmailAddress(parentEmail);
      if (!parentGmailValidation.valid) {
        Alert.alert('Invalid Parent Email', 'Parent email must be a valid @gmail.com address.');
        return;
      }

      if (parentEmail.trim().toLowerCase() === email.trim().toLowerCase()) {
        Alert.alert('Invalid Parent Email', 'A child account cannot use its own email as the parent email.');
        return;
      }

      setVerificationStatus('sending');

      // Import UserManagementService
      const { UserManagementService } = await import('../../services/UserManagementService');

      // Validate parent email exists and child limit not exceeded
      console.log('🔍 Validating parent email...');
      const validation = await UserManagementService.validateChildSignup(parentEmail);

      if (!validation.isValid) {
        setVerificationStatus('none');
        Alert.alert('Parent Validation Failed', validation.error || 'Unable to validate parent information.');
        return;
      }

      console.log('✅ Parent validation successful, sending verification email...');

      const { requestParentApproval } = await import('../../utils/ParentApproval');
      const approvalRes = await requestParentApproval({
        name,
        email,
        password,
        dateOfBirth,
        category,
        parentEmail,
      });

      if (!approvalRes.ok || !approvalRes.token) {
        setVerificationStatus('none');
        Alert.alert('Verification Error', approvalRes.message || 'Failed to send verification email.');
        return;
      }

      setVerificationToken(approvalRes.token!);
      setGeneratedOtpCode(approvalRes.message || null);
      setVerificationStatus('pending');

      // Immediately open the secure parent auth modal
      setShowParentAuthModal(true);

    } catch (error: any) {
      console.error('❌ Verification error:', error);
      setVerificationStatus('none');
      Alert.alert('Error', error.message || 'Failed to send verification email.');
    }
  };

  const handleSignUp = async () => {
    setErrorMessage(null); // Clear previous errors
    try {
      // Validate required fields
      if (!name || !email || !password || !confirmPassword || !dateOfBirth) {
        setErrorMessage('Please fill all required fields.');
        return;
      }

      // Validate Gmail address
      const gmailValidation = validateGmailAddress(email);
      if (!gmailValidation.valid) {
        setErrorMessage(gmailValidation.error || 'Invalid Gmail address.');
        return;
      }

      // Confirm password match
      if (password !== confirmPassword) {
        setErrorMessage('Password and Confirm Password do not match.');
        return;
      }

      // Enforce password strength
      if (!isStrongPassword(password)) {
        setErrorMessage('Password must include uppercase, lowercase, number, special character, and be 6-15 chars long.');
        return;
      }

      // Validate date of birth format
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(dateOfBirth)) {
        setErrorMessage('Please enter date in YYYY-MM-DD format.');
        return;
      }

      // Check if user is too young (under 5) or invalid date
      const userAge = calculateAge(dateOfBirth);
      if (isNaN(userAge) || userAge < 5 || userAge > 120) {
        setErrorMessage('User must be between 5 and 120 years old.');
        return;
      }

      // Prevent duplicate accounts before proceeding to face capture
      const isDuplicate = await checkDuplicateEmail(email);
      if (isDuplicate) {
        setErrorMessage('An account with this email already exists. Please sign in instead.');
        return;
      }

      // Child-specific flow - require parent verification
      if (category === 'child' && PARENT_APPROVAL_ENABLED) {
        if (!parentEmail.trim()) {
          setErrorMessage('Children must provide a parent email address.');
          return;
        }
        if (parentEmail.trim().toLowerCase() === email.trim().toLowerCase()) {
          setErrorMessage('A child account cannot use its own email as the parent email.');
          return;
        }

        if (verificationStatus !== 'verified') {
          setErrorMessage('Please verify your parent\'s email first by clicking "Send Verification" button.');
          return;
        }
      }

      if (isSubmitting) return;
      setIsSubmitting(true);

      const result = await registrationService.registerAccount({
        name,
        email,
        password,
        dateOfBirth,
        category,
        parentEmail: category === 'child' ? parentEmail : '',
        token: verificationToken || undefined,
      });

      Alert.alert(
        'Account created',
        `Welcome to VisionGuard.\n\nA verification email has been sent to:\n${result.email}\n\nPlease verify your email before signing in. Check your inbox and spam folder for the link.`,
        [
          {
            text: 'OK, I will verify',
            onPress: () => router.replace('/(auth)/Login'),
          },
        ],
        { cancelable: false },
      );

    } catch (error) {
      if (error instanceof Error) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage('An unexpected error occurred.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };


  return (
    <>
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={80}
    >
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <AmbientBackdrop />
        <ScrollView
          contentContainerStyle={styles.scrollContainer}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.container}>
            {/* Back Button - Outside header section */}
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.replace('/(auth)/Login')}
            >
              <Ionicons name="arrow-back" size={24} color={colors.text} />
              <Text style={styles.backText}>Back</Text>
            </TouchableOpacity>

            {/* Header Section */}
            <View style={styles.headerSection}>
              <View style={styles.logoContainer}>
                <View style={styles.logoCircle}>
                  <Ionicons name="person-add" size={40} color={colors.textOnPrimary} />
                </View>
              </View>
              <Text style={styles.title}>Create account</Text>
              <Text style={styles.subtitle}>Set up your VisionGuard eye health profile</Text>
            </View>

            {/* Form Section */}
            <View style={styles.formSection}>
              <View style={styles.inputContainer}>
                <Ionicons name="person-outline" size={20} color={colors.textSecondary} style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="Enter your full name"
                  placeholderTextColor={colors.textSecondary}
                  onChangeText={setName}
                  value={name}
                />
              </View>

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
                  placeholder="Create a password"
                  placeholderTextColor={colors.textSecondary}
                  secureTextEntry
                  onChangeText={(text) => {
                    setPassword(text);
                    setErrorMessage(null);
                  }}
                  value={password}
                />
              </View>

              {/* Password Strength Checklist */}
              {password.length > 0 && (
                <View style={styles.passwordCriteriaContainer}>
                  <Text style={[styles.criteriaText, password.length >= 6 && password.length <= 15 ? styles.criteriaMet : styles.criteriaUnmet]}>
                    <Ionicons name={password.length >= 6 && password.length <= 15 ? 'checkmark-circle' : 'close-circle'} size={14} /> 6–15 characters
                  </Text>
                  <Text style={[styles.criteriaText, /[A-Z]/.test(password) ? styles.criteriaMet : styles.criteriaUnmet]}>
                    <Ionicons name={/[A-Z]/.test(password) ? 'checkmark-circle' : 'close-circle'} size={14} /> 1 uppercase
                  </Text>
                  <Text style={[styles.criteriaText, /[a-z]/.test(password) ? styles.criteriaMet : styles.criteriaUnmet]}>
                    <Ionicons name={/[a-z]/.test(password) ? 'checkmark-circle' : 'close-circle'} size={14} /> 1 lowercase
                  </Text>
                  <Text style={[styles.criteriaText, /\d/.test(password) ? styles.criteriaMet : styles.criteriaUnmet]}>
                    <Ionicons name={/\d/.test(password) ? 'checkmark-circle' : 'close-circle'} size={14} /> 1 number
                  </Text>
                  <Text style={[styles.criteriaText, /[^A-Za-z0-9]/.test(password) ? styles.criteriaMet : styles.criteriaUnmet]}>
                    <Ionicons name={/[^A-Za-z0-9]/.test(password) ? 'checkmark-circle' : 'close-circle'} size={14} /> 1 special character
                  </Text>
                </View>
              )}

              <View style={styles.inputContainer}>
                <Ionicons name="shield-checkmark" size={20} color={colors.textSecondary} style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="Confirm password"
                  placeholderTextColor={colors.textSecondary}
                  secureTextEntry
                  onChangeText={(text) => {
                    setConfirmPassword(text);
                    setErrorMessage(null);
                  }}
                  value={confirmPassword}
                />
                {confirmPassword.length > 0 && (
                  <Ionicons
                    name={password === confirmPassword ? "checkmark-circle" : "close-circle"}
                    size={20}
                    color={password === confirmPassword ? colors.success : colors.error}
                    style={{ marginLeft: 8 }}
                  />
                )}
              </View>

              {/* Date of Birth Field */}
              <DateOfBirthPicker
                value={dateOfBirth}
                onDateChange={handleDateOfBirthChange}
                placeholder="Date of Birth (YYYY-MM-DD)"
              />

              {/* Auto Age Category Display based on DOB */}
              {dateOfBirth ? (
                <View style={styles.ageDisplay}>
                  <Text style={styles.ageText}>Age: {calculateAge(dateOfBirth)} years</Text>
                  <Text style={styles.categoryText}>
                    Category: {category === 'child' ? 'Child (under 16)' : category === 'adult' ? 'Adult (16–40)' : 'Adult (40+)'}
                  </Text>
                  {calculateAge(dateOfBirth) < 5 && (
                    <Text style={[styles.categoryText, { color: colors.error }]}>Under 5 — signup not allowed</Text>
                  )}
                </View>
              ) : null}

              {/* Conditional Parent Email Field */}
              {category === 'child' && (
                <>
                  <View style={styles.inputContainer}>
                    <Ionicons name="people-outline" size={20} color={colors.textSecondary} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      placeholder="Parent's email address"
                      placeholderTextColor={colors.textSecondary}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      onChangeText={(text) => {
                        setParentEmail(text);
                        // Reset verification if email changes after verification
                        if (verificationStatus === 'verified') {
                          setVerificationStatus('none');
                          setVerificationToken(null);
                          setIsListening(false);
                        }
                      }}
                      value={parentEmail}
                    />
                  </View>

                  {/* Send Verification Button */}
                  <TouchableOpacity
                    style={[
                      styles.verificationButton,
                      verificationStatus === 'verified' && styles.verifiedButton,
                      (verificationStatus === 'sending' || verificationStatus === 'verified' || !parentEmail) && styles.disabledButton
                    ]}
                    onPress={handleSendVerification}
                    disabled={verificationStatus === 'sending' || verificationStatus === 'verified' || !parentEmail}
                  >
                    {verificationStatus === 'sending' && (
                      <ActivityIndicator size="small" color={colors.textOnPrimary} style={{ marginRight: 8 }} />
                    )}
                    {verificationStatus === 'verified' && (
                      <Ionicons name="checkmark-circle" size={20} color={colors.textOnPrimary} style={{ marginRight: 8 }} />
                    )}
                    <Text style={styles.verificationButtonText}>
                      {verificationStatus === 'none' && 'Send verification'}
                      {verificationStatus === 'sending' && 'Sending…'}
                      {verificationStatus === 'pending' && 'Resend code'}
                      {verificationStatus === 'verified' && 'Parent verified'}
                    </Text>
                  </TouchableOpacity>

                  {/* Pending status — open the secure parent auth modal */}
                  {verificationStatus === 'pending' && (
                    <TouchableOpacity
                      style={[styles.verificationButton, { backgroundColor: colors.success, marginTop: 8 }]}
                      onPress={() => setShowParentAuthModal(true)}
                    >
                      <Ionicons name="shield-checkmark-outline" size={16} color={colors.textOnPrimary} style={{ marginRight: 6 }} />
                      <Text style={styles.verificationButtonText}>Open parent verification →</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {/* Error Message Display */}
              {errorMessage && (
                <View style={styles.errorContainer}>
                  <Ionicons name="alert-circle" size={20} color={colors.error} />
                  <Text style={styles.errorText}>{errorMessage}</Text>
                </View>
              )}

              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  ((category === 'child' && verificationStatus !== 'verified') || isSubmitting) &&
                    styles.disabledButton,
                ]}
                onPress={handleSignUp}
                disabled={(category === 'child' && verificationStatus !== 'verified') || isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color={colors.textOnPrimary} style={{ marginRight: 8 }} />
                ) : null}
                <Text style={styles.primaryButtonText}>
                  {isSubmitting ? 'Creating account…' : 'Create account'}
                </Text>
                {!isSubmitting && (
                  <Ionicons name="arrow-forward" size={20} color={colors.textOnPrimary} style={styles.buttonIcon} />
                )}
              </TouchableOpacity>
            </View>

            {/* Footer */}
            <View style={styles.footerSection}>
              <View style={styles.loginContainer}>
                <Text style={styles.loginText}>Already have an account? </Text>
                <TouchableOpacity onPress={() => router.push('/Login')}>
                  <Text style={styles.loginLink}>Sign in</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>

    {/* Secure parent auth modal — full screen, blocks all interaction */}
    {verificationToken && generatedOtpCode && (
      <ParentAuthModal
        visible={showParentAuthModal}
        parentEmail={parentEmail}
        verificationToken={verificationToken}
        otp={generatedOtpCode}
        onSuccess={() => {
          setShowParentAuthModal(false);
          setVerificationStatus('verified');
          Alert.alert(
            'Parent verified',
            'Identity confirmed. You can now create your account.',
            [{ text: 'Continue →' }]
          );
        }}
        onCancel={() => {
          setShowParentAuthModal(false);
          // Keep status as pending so they can re-open the modal
        }}
      />
    )}
    </>
  );
}

function createStyles(
  colors: ReturnType<typeof useTheme>['colors'],
  fonts: ReturnType<typeof useTheme>['fonts'],
  glass: ReturnType<typeof getGlassTokens>,
) {
  return StyleSheet.create({
  scrollContainer: {
    flexGrow: 1,
    backgroundColor: colors.background,
    paddingBottom: height * 0.05,
  },
  container: {
    flex: 1,
    paddingHorizontal: width * 0.06,
  },

  // Header Section
  headerSection: {
    alignItems: 'center',
    marginTop: height * 0.01,
    marginBottom: height * 0.04,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: height * 0.06,
    marginBottom: 20,
    padding: 8,
  },
  backText: {
    fontSize: fonts.medium,
    color: colors.text,
    marginLeft: 8,
    fontWeight: '500',
  },
  logoContainer: {
    marginBottom: 24,
  },
  logoCircle: {
    width: 85,
    height: 85,
    borderRadius: 42.5,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: glass.shadowColor,
    shadowOffset: glass.shadowOffset,
    shadowOpacity: glass.shadowOpacity,
    shadowRadius: glass.shadowRadius,
    elevation: 8,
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
    lineHeight: 22,
    marginTop: 4,
  },

  // Form Section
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
    marginBottom: 18,
    paddingHorizontal: 16,
    paddingVertical: 4,
    minHeight: 52,
  },
  inputIcon: {
    marginRight: 12,
  },
  input: {
    flex: 1,
    height: 52,
    fontSize: fonts.medium,
    color: colors.text,
    fontWeight: '400',
  },
  selectorContainer: {
    backgroundColor: glass.fillStrong,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: glass.border,
    marginBottom: 18,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  selectorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  selectorLabel: {
    fontSize: fonts.medium,
    color: colors.text,
    marginLeft: 12,
    fontWeight: '500',
  },
  pickerContainer: {
    borderRadius: 8,
    overflow: 'hidden',
  },
  picker: {
    width: '100%',
    color: colors.text,
  },
  primaryButton: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingVertical: 16,
    marginTop: 24,
    minHeight: 52,
    shadowColor: glass.shadowColor,
    shadowOffset: glass.shadowOffset,
    shadowOpacity: glass.shadowOpacity,
    shadowRadius: glass.shadowRadius,
    elevation: 6,
  },
  disabledButton: {
    backgroundColor: colors.border,
    opacity: 0.6,
  },
  verificationButton: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.info,
    borderRadius: 14,
    paddingVertical: 14,
    marginBottom: 16,
    minHeight: 48,
    shadowColor: glass.shadowColor,
    shadowOffset: glass.shadowOffset,
    shadowOpacity: glass.shadowOpacity,
    shadowRadius: glass.shadowRadius,
    elevation: 4,
  },
  verifiedButton: {
    backgroundColor: colors.success,
  },
  verificationButtonText: {
    color: colors.textOnPrimary,
    fontSize: fonts.small,
    fontWeight: '600',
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

  // Footer Section
  footerSection: {
    marginTop: height * 0.05,
    paddingBottom: height * 0.02,
  },
  loginContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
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

  // Age Display
  ageDisplay: {
    backgroundColor: colors.successSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 18,
    borderLeftWidth: 4,
    borderLeftColor: colors.success,
  },
  ageText: {
    fontSize: fonts.medium,
    color: colors.text,
    fontWeight: '600',
    marginBottom: 4,
  },
  categoryText: {
    fontSize: fonts.small,
    color: colors.success,
    fontWeight: '500',
  },
  passwordCriteriaContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 16,
    marginTop: -8,
    paddingHorizontal: 4,
  },
  criteriaText: {
    fontSize: fonts.xsmall,
    marginRight: 12,
    marginBottom: 4,
  },
  criteriaMet: {
    color: colors.success,
  },
  criteriaUnmet: {
    color: colors.textSecondary,
  },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.errorSoft,
    padding: 12,
    borderRadius: 12,
    marginTop: 8,
    marginBottom: 16,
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
  });
}
