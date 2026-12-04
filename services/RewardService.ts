/**
 * RewardService.ts
 *
 * Local-first points / streak storage. The rules themselves live in
 * `utils/rewardEngine.ts` so they can be unit tested; this file only handles
 * AsyncStorage persistence and exposes the single shared instance.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ACTION_LABELS,
  ACTION_POINTS,
  DEFAULT_REWARD_STATE,
  applyAward,
  applyBonus,
  normalizeRewardState,
} from '../utils/rewardEngine';
import type {
  AwardResult,
  RewardAction,
  RewardState,
} from '../utils/rewardEngine';

export type { RewardAction, RewardState };
export { getLevel } from '../utils/rewardEngine';

export type RewardResult = AwardResult;

const STORAGE_KEY = '@visionguard:rewards:v1';

class RewardServiceImpl {
  private cache: RewardState | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  async getState(): Promise<RewardState> {
    if (this.cache) return normalizeRewardState(this.cache);
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (!raw) {
        this.cache = { ...DEFAULT_REWARD_STATE };
        return normalizeRewardState(this.cache);
      }
      const parsed = JSON.parse(raw) as RewardState;
      this.cache = {
        ...DEFAULT_REWARD_STATE,
        ...parsed,
        todayActions: Array.isArray(parsed.todayActions) ? parsed.todayActions : [],
      };
      return normalizeRewardState(this.cache);
    } catch {
      this.cache = { ...DEFAULT_REWARD_STATE };
      return normalizeRewardState(this.cache);
    }
  }

  private async persist(state: RewardState): Promise<void> {
    this.cache = state;
    this.writeChain = this.writeChain.then(async () => {
      try {
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (error) {
        console.warn('[RewardService] Failed to persist rewards:', error);
      }
    });
    await this.writeChain;
  }

  /**
   * Award points for an action. Returns `awarded: false` when the action was
   * already completed today (so the UI can still show a completion state).
   */
  async award(action: RewardAction): Promise<RewardResult> {
    const current = await this.getState();
    const result = applyAward(current, action);

    if (!result.awarded) {
      return result;
    }

    await this.persist(result.state);
    return result;
  }

  /** Add an arbitrary bonus (e.g. parent-configured reward). */
  async addBonus(points: number): Promise<RewardState> {
    const current = await this.getState();
    const next = applyBonus(current, points);
    await this.persist(next);
    return next;
  }

  async reset(): Promise<RewardState> {
    const next: RewardState = {
      ...DEFAULT_REWARD_STATE,
      updatedAt: new Date().toISOString(),
    };
    await this.persist(next);
    return next;
  }

  getActionLabel(action: RewardAction): string {
    return ACTION_LABELS[action];
  }

  getActionPoints(action: RewardAction): number {
    return ACTION_POINTS[action];
  }
}

const RewardService = new RewardServiceImpl();
export default RewardService;
