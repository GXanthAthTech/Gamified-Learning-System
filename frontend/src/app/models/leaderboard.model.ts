export interface DailyPointsEntry {
  displayName: string;
  friendCode: string;
  avatarKey: string;
  pointsEarned: number;
  attempts: number;
  isCurrentUser: boolean;
}

export interface DailyFastestClearEntry {
  displayName: string;
  friendCode: string;
  avatarKey: string;
  lessonId: number;
  lessonTitle: string;
  durationSeconds: number;
  percentage: number;
  completedAt: string;
  isCurrentUser: boolean;
}

export interface DailyFriendLeaderboards {
  date: string;
  points: DailyPointsEntry[];
  fastestClears: DailyFastestClearEntry[];
}
