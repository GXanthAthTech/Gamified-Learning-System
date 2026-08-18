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

export interface StudentTrackingSummary {
  assignedLessons: number;
  attemptedLessons: number;
  completedLessons: number;
  totalAttempts: number;
  averageScore: number;
  passRate: number;
  lastActivity: string | null;
}

export interface StudentTrackingLesson {
  id: number;
  title: string;
  assigned: boolean;
  maxAttempts: number;
  attempts: number;
  bestPercentage: number | null;
  averagePercentage: number | null;
  bestScore: number | null;
  totalPoints: number | null;
  passed: boolean;
  lastAttemptAt: string | null;
}

export interface StudentTrackingAttempt {
  id: number;
  lessonId: number;
  lessonTitle: string;
  attemptNumber: number;
  score: number;
  totalPoints: number;
  percentage: number;
  grade: string;
  completedAt: string;
}

export interface StudentTrackingData {
  student: {
    displayName: string;
    friendCode: string;
    level: number;
    totalXp: number;
    currentStreak: number;
    longestStreak: number;
  };
  summary: StudentTrackingSummary;
  lessons: StudentTrackingLesson[];
  attempts: StudentTrackingAttempt[];
}
