import { useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';

interface ProtectedRouteProps {
    children: React.ReactNode;
}

/**
 * Redirects unauthenticated users to Login. It deliberately does not check
 * face verification: that gate was removed from the auth flow.
 */
export default function ProtectedRoute({ children }: ProtectedRouteProps) {
    const { user, isAuthenticated, isLoading } = useAuth();
    const { colors } = useTheme();
    const router = useRouter();

    useEffect(() => {
        if (isLoading) return; // Wait for the auth check to complete

        if (!isAuthenticated || !user) {
            try {
                router.replace('/(auth)/Login');
            } catch (error) {
                console.error('Navigation error:', error);
            }
        }
    }, [isAuthenticated, isLoading, user, router]);

    if (isLoading) {
        return (
            <View style={[styles.container, { backgroundColor: colors.background }]}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={[styles.text, { color: colors.text }]}>
                    Checking your session…
                </Text>
            </View>
        );
    }

    if (!isAuthenticated || !user) {
        return (
            <View style={[styles.container, { backgroundColor: colors.background }]}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={[styles.text, { color: colors.text }]}>
                    Redirecting to sign in…
                </Text>
            </View>
        );
    }

    return <>{children}</>;
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    text: {
        marginTop: 16,
        fontSize: 16,
    },
});
