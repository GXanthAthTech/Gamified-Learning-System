export type LessonStatus = 'active' | 'archived';
export type LessonType = 'quiz' | 'guided';

export interface LessonSummary {
  id: number;
  title: string;
  description: string;
  estimatedMinutes: number;
  maxAttempts: number;
  lessonType: LessonType;
  content: string | null;
  timeLimitMinutes: number | null;
  status: LessonStatus;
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
  content?: string | null;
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
  attemptsUsed: number;
  attemptsRemaining: number;
  passed: boolean;
  experienceAwarded: number;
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

export interface AttemptSession {
  id: number;
  attemptNumber: number;
  startedAt: string;
  expiresAt: string;
  remainingSeconds: number;
}
