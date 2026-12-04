import { onAuthStateChanged, User } from 'firebase/auth';
import { useEffect, useState } from 'react';
import { auth } from '../firebase/firebaseConfig';

interface AuthState {
    user: User | null;
    isAuthenticated: boolean;
    /**
     * Kept for backwards compatibility with older screens. Face verification
     * is no longer part of the auth flow, so this mirrors `isAuthenticated`.
     */
    isFaceVerified: boolean;
    isLoading: boolean;
}

/**
 * Tracks Firebase authentication state.
 *
 * Face verification used to gate every protected route. It was removed from
 * the login/signup flow because it was slow and unreliable in low light, and
 * because it never provided a real security boundary. Account security is
 * handled by Firebase Auth (email verification + password + rate limiting).
 */
export function useAuth(): AuthState {
    const [authState, setAuthState] = useState<AuthState>({
        user: null,
        isAuthenticated: false,
        isFaceVerified: false,
        isLoading: true,
    });

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, (user: User | null) => {
            if (!user) {
                setAuthState({
                    user: null,
                    isAuthenticated: false,
                    isFaceVerified: false,
                    isLoading: false,
                });
                return;
            }

            setAuthState({
                user,
                isAuthenticated: true,
                isFaceVerified: true,
                isLoading: false,
            });
        });

        return () => unsubscribe();
    }, []);

    return authState;
}
