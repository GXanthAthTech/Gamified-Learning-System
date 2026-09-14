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
  progression: {
    experiencePoints: number;
    level: number;
    experienceIntoLevel: number;
    experienceToNextLevel: number;
    experienceRequiredForNextLevel: number;
  };
}
