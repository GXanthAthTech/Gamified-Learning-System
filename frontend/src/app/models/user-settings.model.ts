export type ThemePreference = 'light' | 'dark';
export type FriendRequestMode = 'ask' | 'auto_accept' | 'auto_block';

export interface UserSettings {
  theme: ThemePreference;
  muteCompetitionNotifications: boolean;
  muteTeacherNotifications: boolean;
  friendRequestMode: FriendRequestMode;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: 'light',
  muteCompetitionNotifications: false,
  muteTeacherNotifications: false,
  friendRequestMode: 'ask'
};
