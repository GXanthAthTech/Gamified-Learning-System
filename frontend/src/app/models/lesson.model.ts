export type LessonStatus = 'active' | 'archived';
export type LessonType = 'quiz' | 'guided';

export interface LessonSummary {
  id: number;
  title: string;
  description: string;
  estimatedMinutes: number;
  maxAttempts: number;
  status: LessonStatus;
  lessonType: LessonType;
  content: string;
  timeLimitMinutes: number | null;
  difficultyTrackCode?: 'easy' | 'medium' | 'hard' | null;
  assignedByTeacher?: boolean;
  questionCount: number;
  attemptsUsed: number;
  attemptsRemaining: number;
  bestScore: number | null;
  totalPoints: number | null;
  bestPercentage: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface QuizQuestion {
  id?: number;
  position?: number;
  prompt: string;
  options: string[];
  correctAnswer: number;
  points: number;
  explanation?: string | null;
}

export interface Lesson extends LessonSummary {
  questions: QuizQuestion[];
}

export interface LessonUpload {
  title: string;
  description: string;
  estimatedMinutes: number;
  maxAttempts: number;
  lessonType?: LessonType;
  content?: string;
  timeLimitMinutes?: number | null;
  questions: QuizQuestion[];
}

export interface Progression {
  experiencePoints: number;
  level: number;
  experienceIntoLevel: number;
  experienceToNextLevel: number;
  experienceRequiredForNextLevel: number;
}

export interface LessonResult {
  id: number;
  attemptNumber: number;
  score: number;
  totalPoints: number;
  percentage: number;
  grade: string;
  completedAt: string;
  durationSeconds: number | null;
  attemptsUsed: number;
  attemptsRemaining: number;
  passed: boolean;
  disregarded?: boolean;
  disregardedReason?: 'shield' | 'retry' | null;
  shieldProtected?: boolean;
  experienceAwarded: number;
  xpMultiplierApplied?: number;
  xpMultiplierLessonsRemaining?: number;
  progression: Progression;
  currentStreak: number;
  longestStreak: number;
  achievementsAwarded: number;
}

export interface DashboardSummary {
  totalLessons: number;
  lessonsCompleted: number;
  quizPoints: number;
  availablePoints: number;
  overallProgress: number;
  experiencePoints: number;
  level: number;
  experienceIntoLevel: number;
  experienceToNextLevel: number;
  experienceRequiredForNextLevel: number;
  currentStreak: number;
  longestStreak: number;
  achievementCount: number;
}
