export type PowerUpType = 'retry' | 'shield' | 'xp_125' | 'xp_150' | 'xp_200';

export interface PowerUpCounts {
  retry: number;
  shield: number;
  xp125: number;
  xp150: number;
  xp200: number;
}

export interface ActiveXpMultiplier {
  type: 'xp_125' | 'xp_150' | 'xp_200';
  multiplier: number;
  lessonsRemaining: number;
}

export interface RetryEligibleAttempt {
  attemptId: number;
  lessonId: number;
  lessonTitle: string;
  attemptNumber: number;
  percentage: number;
  score: number;
  totalPoints: number;
  durationSeconds: number | null;
  completedAt: string;
}

export interface PowerUpInventory {
  isInfinite: boolean;
  inventory: PowerUpCounts;
  shieldActive: boolean;
  activeMultiplier: ActiveXpMultiplier | null;
  retryEligible: RetryEligibleAttempt[];
}
