/**
 * RewardsContext.tsx
 *
 * Provides the points / streak state to any screen or background component.
 * Kept separate from ScreenTimeContext so it can be consumed cheaply on the
 * home dashboard and inside the enforced-break overlay.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import RewardService, {
  getLevel,
  RewardAction,
  RewardState,
} from '../services/RewardService';
import { auth, db } from '../firebase/firebaseConfig';
import { doc, updateDoc } from 'firebase/firestore';

/** Mirror the local rewards state to the user document for the parent dashboard. */
function syncRewardsToFirestore(state: RewardState): void {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  void updateDoc(doc(db, 'user', uid), {
    carePoints: state.points,
    careStreak: state.streak,
    carePointsUpdatedAt: new Date().toISOString(),
  }).catch(() => undefined);
}

interface RewardsContextValue {
  state: RewardState;
  loading: boolean;
  level: ReturnType<typeof getLevel>;
  award: (action: RewardAction) => Promise<{ awarded: boolean; points: number }>;
  refresh: () => Promise<void>;
}

const EMPTY_STATE: RewardState = {
  points: 0,
  todayPoints: 0,
  streak: 0,
  lastActiveDate: null,
  todayActions: [],
  updatedAt: new Date(0).toISOString(),
};

const RewardsContext = createContext<RewardsContextValue | undefined>(undefined);

export function RewardsProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<RewardState>(EMPTY_STATE);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const next = await RewardService.getState();
    setState(next);
    setLoading(false);
    syncRewardsToFirestore(next);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const award = useCallback(async (action: RewardAction) => {
    const result = await RewardService.award(action);
    setState(result.state);
    syncRewardsToFirestore(result.state);
    return { awarded: result.awarded, points: result.points };
  }, []);

  const level = useMemo(() => getLevel(state.points), [state.points]);

  const value = useMemo<RewardsContextValue>(
    () => ({ state, loading, level, award, refresh }),
    [state, loading, level, award, refresh],
  );

  return <RewardsContext.Provider value={value}>{children}</RewardsContext.Provider>;
}

export function useRewards(): RewardsContextValue {
  const ctx = useContext(RewardsContext);
  if (!ctx) {
    throw new Error('useRewards must be used inside <RewardsProvider>');
  }
  return ctx;
}
