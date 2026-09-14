export type QuestCadence = 'daily' | 'weekly' | 'permanent';

export interface QuestItem {
  code: string;
  cadence: QuestCadence;
  title: string;
  description: string;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
  rewardXp: number;
  rewardPowerUp: { type: string; label: string; quantity: number } | null;
}

export interface QuestBoard {
  date: string;
  weekStart: string;
  dailyReset: string;
  weeklyReset: string;
  daily: QuestItem[];
  weekly: QuestItem[];
  permanent: QuestItem[];
}

export interface QuestClaimResult {
  message: string;
  questCode: string;
  rewardXp: number;
  powerUpReward: { type: string; label: string; quantity: number; infinite: boolean } | null;
  progression: {
    experiencePoints: number;
    level: number;
    experienceIntoLevel: number;
    experienceToNextLevel: number;
    experienceRequiredForNextLevel: number;
  };
}
