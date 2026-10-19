export type DifficultyTrackCode = 'easy' | 'medium' | 'hard';

export interface DifficultyTrackLesson {
  templateCode: string;
  title: string;
  description: string;
  estimatedMinutes: number;
  maxAttempts: number;
  questionCount: number;
}

export interface DifficultyTrack {
  code: DifficultyTrackCode;
  name: string;
  description: string;
  sortOrder: number;
  enrolled: boolean;
  enrolledAt: string | null;
  lessons: DifficultyTrackLesson[];
}
