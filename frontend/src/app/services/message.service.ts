import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { BroadcastNotification, DirectMessage, MessageAccountType, MessageContact, SentBroadcast } from '../models/message.model';

@Injectable({ providedIn: 'root' })
export class MessageService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${String(environment.apiUrl || '').replace(/\/+$/, '')}/api/messages`;
  private pollHandle: number | null = null;

  readonly unreadCount = signal(0);

  getContacts(): Observable<{ accountType: MessageAccountType; contacts: MessageContact[] }> {
    return this.http.get<{ accountType: MessageAccountType; contacts: MessageContact[] }>(`${this.baseUrl}/contacts`, {
      headers: this.authHeaders()
    });
  }

  getConversation(contactId: number): Observable<{
    contact: { id: number; displayName: string; accountType: MessageAccountType };
    messages: DirectMessage[];
  }> {
    return this.http.get<{
      contact: { id: number; displayName: string; accountType: MessageAccountType };
      messages: DirectMessage[];
    }>(`${this.baseUrl}/conversations/${contactId}`, { headers: this.authHeaders() });
  }

  sendMessage(contactId: number, body: string): Observable<{ message: string; directMessage: DirectMessage }> {
    return this.http.post<{ message: string; directMessage: DirectMessage }>(
      `${this.baseUrl}/conversations/${contactId}`,
      { body },
      { headers: this.authHeaders() }
    );
  }

  getNotifications(): Observable<{ notifications: BroadcastNotification[] }> {
    return this.http.get<{ notifications: BroadcastNotification[] }>(`${this.baseUrl}/notifications`, {
      headers: this.authHeaders()
    });
  }

  markNotificationRead(notificationId: number): Observable<{ message: string; readAt: string }> {
    return this.http.put<{ message: string; readAt: string }>(
      `${this.baseUrl}/notifications/${notificationId}/read`,
      {},
      { headers: this.authHeaders() }
    );
  }

  markAllNotificationsRead(): Observable<{ message: string }> {
    return this.http.put<{ message: string }>(`${this.baseUrl}/notifications/read-all`, {}, {
      headers: this.authHeaders()
    });
  }

  getBroadcasts(): Observable<{ broadcasts: SentBroadcast[] }> {
    return this.http.get<{ broadcasts: SentBroadcast[] }>(`${this.baseUrl}/broadcasts`, {
      headers: this.authHeaders()
    });
  }

  sendBroadcast(title: string, body: string): Observable<{
    message: string;
    notificationId: number;
    recipientCount: number;
    createdAt: string;
  }> {
    return this.http.post<{
      message: string;
      notificationId: number;
      recipientCount: number;
      createdAt: string;
    }>(`${this.baseUrl}/broadcasts`, { title, body }, { headers: this.authHeaders() });
  }

  // Refresh unread message count shown in main navigation
  refreshUnreadCount(): void {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token');
    if (!token) {
      this.unreadCount.set(0);
      return;
    }

    this.http.get<{ total: number }>(`${this.baseUrl}/unread-count`, { headers: this.authHeaders() }).subscribe({
      next: ({ total }) => this.unreadCount.set(Number(total || 0)),
      error: () => this.unreadCount.set(0)
    });
  }

  // Start periodic unread-count checks without duplicating interval
  startUnreadPolling(): void {
    if (this.pollHandle !== null) return;
    this.refreshUnreadCount();
    this.pollHandle = window.setInterval(() => this.refreshUnreadCount(), 30000);
  }

  // Stop periodic checks and clear active interval
  stopUnreadPolling(): void {
    if (this.pollHandle !== null) {
      window.clearInterval(this.pollHandle);
      this.pollHandle = null;
    }
    this.unreadCount.set(0);
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
