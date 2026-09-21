export type MessageAccountType = 'student' | 'teacher';

export interface MessageContact {
  id: number;
  displayName: string;
  accountType: MessageAccountType;
  latestMessage: string | null;
  latestMessageAt: string | null;
  latestMessageIsMine: boolean;
  unreadCount: number;
}

export interface DirectMessage {
  id: number;
  senderUserId: number;
  recipientUserId: number;
  body: string;
  createdAt: string;
  readAt: string | null;
  isMine: boolean;
}

export interface BroadcastNotification {
  id: number;
  title: string;
  body: string;
  teacherName: string;
  createdAt: string;
  readAt: string | null;
  unread: boolean;
}

export interface SentBroadcast {
  id: number;
  title: string;
  body: string;
  createdAt: string;
  recipientCount: number;
  readCount: number;
}
