/**
 * SessionManager.tsx
 * 
 * Provides a unified SessionContext:
 * 1. Single source of truth for Firebase authentication state across the entire app.
 * 2. Automatically triggers SessionCleanup when the authenticated user changes or logs out.
 * 3. Prevents duplicate auth listeners and race conditions.
 */

import { User, onAuthStateChanged } from 'firebase/auth';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth } from '../firebase/firebaseConfig';
import SessionCleanup from '../utils/SessionCleanup';

interface SessionContextValue {
  user: User | null;
  isLoading: boolean;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

export const SessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    let lastUid: string | null = null;

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (lastUid && currentUser?.uid !== lastUid) {
        // User changed or logged out — wipe previous user's listeners & local state
        console.log('[SessionManager] User switched or logged out. Executing session wipe.');
        SessionCleanup.detachAllListeners();
      }

      lastUid = currentUser?.uid || null;
      setUser(currentUser);
      setIsLoading(false);
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const logout = async () => {
    await SessionCleanup.runFullLogout();
    setUser(null);
  };

  return (
    <SessionContext.Provider value={{ user, isLoading, logout }}>
      {children}
    </SessionContext.Provider>
  );
};

export const useSession = (): SessionContextValue => {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return context;
};
