import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { FriendRequest, FriendSummary, FriendshipStatus, PublicProfile } from '../models/profile.model';

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api/profiles`;

  getMyProfile(): Observable<{ profile: PublicProfile }> {
    return this.http.get<{ profile: PublicProfile }>(`${this.baseUrl}/me`, { headers: this.authHeaders() });
  }

  getPublicProfile(friendCode: string): Observable<{ profile: PublicProfile; friendshipStatus: FriendshipStatus }> {
    return this.http.get<{ profile: PublicProfile; friendshipStatus: FriendshipStatus }>(`${this.baseUrl}/${friendCode}`, { headers: this.authHeaders() });
  }

  updateAvatar(avatarKey: string): Observable<{ message: string; profile: PublicProfile }> {
    return this.http.patch<{ message: string; profile: PublicProfile }>(`${this.baseUrl}/me/avatar`, { avatarKey }, { headers: this.authHeaders() });
  }

  getFriends(): Observable<{ friends: FriendSummary[] }> {
    return this.http.get<{ friends: FriendSummary[] }>(`${this.baseUrl}/me/friends`, { headers: this.authHeaders() });
  }

  getFriendRequests(): Observable<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }> {
    return this.http.get<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }>(`${this.baseUrl}/me/friend-requests`, { headers: this.authHeaders() });
  }

  sendFriendRequest(friendCode: string): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/me/friend-requests`, { friendCode }, { headers: this.authHeaders() });
  }

  acceptFriendRequest(requestId: number): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/me/friend-requests/${requestId}/accept`, {}, { headers: this.authHeaders() });
  }

  removeFriendRequest(requestId: number): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/me/friend-requests/${requestId}`, { headers: this.authHeaders() });
  }

  removeFriend(friendCode: string): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/me/friends/${friendCode}`, { headers: this.authHeaders() });
  }

  avatarUrl(avatarKey: string): string { return `assets/avatars/${avatarKey}.png`; }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
