export type CompetitionStatus = 'scheduled' | 'live' | 'ended';
export type CompetitionLeaderboardVisibility = 'live' | 'final';

export interface CompetitionWinnerBadge {
  id: number;
  code: string;
  name: string;
  description: string;
  badgeKey: string;
}

export interface CompetitionSummary {
  id: number;
  title: string;
  description: string;
  teacherName: string;
  createdByUserId: number;
  availableFrom: string;
  availableUntil: string;
  registrationDeadline: string | null;
  requiredLevel: number | null;
  maxParticipants: number | null;
  participantTimeLimitMinutes: number | null;
  leaderboardVisibility: CompetitionLeaderboardVisibility;
  requireSequence: boolean;
  winnerBadge: CompetitionWinnerBadge | null;
  quizCount: number;
  participantCount: number;
  possiblePoints: number;
  status: CompetitionStatus;
  registered: boolean;
  levelEligible: boolean;
  registrationOpen: boolean;
  capacityAvailable: boolean;
  isOwner: boolean;
}

export interface CompetitionQuizSummary {
  id: number;
  position: number;
  title: string;
  description: string;
  estimatedMinutes: number;
  lessonType: 'quiz' | 'guided';
  timeLimitMinutes: number | null;
  totalPoints: number;
  attempted: boolean;
  locked: boolean;
  result: {
    score: number;
    totalPoints: number;
    percentage: number;
    durationSeconds: number;
    completedAt: string;
  } | null;
}

export interface CompetitionDetail extends CompetitionSummary {
  registration: {
    joinedAt: string;
    startedAt: string | null;
    completedAt: string | null;
    effectiveDeadline: string | null;
  } | null;
  progress: {
    completedQuizzes: number;
    totalQuizzes: number;
  };
  canStart: boolean;
  inProgress: boolean;
  quizzes: CompetitionQuizSummary[];
}

export interface TeacherCompetitionQuiz {
  id: number;
  title: string;
  description: string;
  lessonType: 'quiz' | 'guided';
  timeLimitMinutes: number | null;
  questionCount: number;
  totalPoints: number;
}

export interface CompetitionCreatePayload {
  title: string;
  description: string;
  availableFrom: string;
  availableUntil: string;
  registrationDeadline: string | null;
  requiredLevel: number | null;
  maxParticipants: number | null;
  participantTimeLimitMinutes: number | null;
  leaderboardVisibility: CompetitionLeaderboardVisibility;
  requireSequence: boolean;
  winnerAchievementId: number | null;
  lessonIds: number[];
}

export interface CompetitionLeaderboardEntry {
  rank: number;
  userId: number;
  displayName: string;
  friendCode: string;
  score: number;
  totalPossible: number;
  percentage: number;
  quizzesCompleted: number;
  totalQuizzes: number;
  totalDurationSeconds: number;
  complete: boolean;
  completedAt: string | null;
  isCurrentUser: boolean;
}

export interface CompetitionQuizQuestion {
  id: number;
  position: number;
  prompt: string;
  options: string[];
  points: number;
}

export interface CompetitionQuiz {
  id: number;
  competitionId: number;
  position: number;
  title: string;
  description: string;
  estimatedMinutes: number;
  lessonType: 'quiz' | 'guided';
  timeLimitMinutes: number | null;
  totalPoints: number;
  powerupsDisabled: true;
  quizStartedAt: string;
  quizDeadline: string;
  questions: CompetitionQuizQuestion[];
}

export interface CompetitionQuizResult {
  score: number;
  totalPoints: number;
  percentage: number;
  grade: string;
  durationSeconds: number;
  completedQuizzes: number;
  totalQuizzes: number;
  competitionComplete: boolean;
  nextQuizId: number | null;
  experienceAwarded: 0;
  powerupsUsed: false;
}
