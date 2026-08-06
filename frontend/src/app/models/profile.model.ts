export interface ProfileBadge {
  code: string;
  name: string;
  description: string;
  badgeKey: string;
  awardedAt: string;
}

export interface PublicProfile {
  friendCode: string;
  displayName: string;
  avatarKey: string;
  avatarBorder: string;
  level: number;
  totalXp: number;
  currentStreak: number;
  longestStreak: number;
  accountType: 'student' | 'teacher';
  badges: ProfileBadge[];
}
