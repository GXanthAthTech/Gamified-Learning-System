export interface StudentRecord {
  id: number;
  displayName: string;
  friendCode: string;
  avatarKey: string;
  level: number;
  totalXp: number;
  currentStreak: number;
  longestStreak: number;
  completedLessons: number;
}

export interface AssignableLesson {
  id: number;
  title: string;
  description: string;
  estimatedMinutes: number;
  assigned: boolean;
}
