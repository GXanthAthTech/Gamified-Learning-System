import { HttpClient, HttpHeaders, HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, tap, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { FriendRequest, FriendSummary, FriendshipStatus, PublicProfile } from '../models/profile.model';

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly http = inject(HttpClient);
  private readonly apiRoot = String(environment.apiUrl || '').replace(/\/+$/, '');
  private readonly baseUrl = `${this.apiRoot}/api/profiles`;

  constructor() {
    console.info('[ProfileService] initialised', {
      apiUrl: environment.apiUrl,
      normalizedApiRoot: this.apiRoot,
      profileBaseUrl: this.baseUrl,
      pageOrigin: window.location.origin
    });
  }

  getMyProfile(): Observable<{ profile: PublicProfile }> {
    return this.http.get<{ profile: PublicProfile }>(`${this.baseUrl}/me`, { headers: this.authHeaders() });
  }

  getPublicProfile(friendCode: string): Observable<{ profile: PublicProfile; friendshipStatus: FriendshipStatus }> {
    const code = String(friendCode || '').trim();
    const url = `${this.baseUrl}/${encodeURIComponent(code)}`;
    const startedAt = performance.now();
    console.groupCollapsed(`[ProfileSearch] GET ${url}`);
    console.info('[ProfileSearch] friendCode:', code);
    console.info('[ProfileSearch] token present:', this.hasToken());
    console.info('[ProfileSearch] frontend origin:', window.location.origin);
    console.info('[ProfileSearch] API root:', this.apiRoot);
    console.groupEnd();

    return this.http
      .get<{ profile: PublicProfile; friendshipStatus: FriendshipStatus }>(url, { headers: this.authHeaders() })
      .pipe(
        timeout(12000),
        tap({
          next: (body) => console.info('[ProfileSearch] SUCCESS', {
            elapsedMs: Math.round(performance.now() - startedAt),
            friendCode: code,
            friendshipStatus: body.friendshipStatus,
            profile: body.profile
          }),
          error: (error) => console.error('[ProfileSearch] FAILED', {
            elapsedMs: Math.round(performance.now() - startedAt),
            friendCode: code,
            url,
            name: error?.name,
            status: error?.status,
            statusText: error?.statusText,
            message: error?.message,
            responseBody: error?.error
          })
        })
      );
  }

  updateAvatar(avatarKey: string): Observable<{ message: string; profile: PublicProfile }> {
    return this.http.patch<{ message: string; profile: PublicProfile }>(`${this.baseUrl}/me/avatar`, { avatarKey }, { headers: this.authHeaders() });
  }

  getFriends(): Observable<{ friends: FriendSummary[] }> {
    const url = `${this.baseUrl}/me/friends`;
    const startedAt = performance.now();
    console.info('[FriendsList] GET', { url, tokenPresent: this.hasToken() });
    return this.http.get<{ friends: FriendSummary[] }>(url, { headers: this.authHeaders() }).pipe(
      timeout(12000),
      tap({
        next: (body) => console.info('[FriendsList] SUCCESS', {
          elapsedMs: Math.round(performance.now() - startedAt),
          count: body.friends?.length ?? 0,
          friends: body.friends
        }),
        error: (error) => console.error('[FriendsList] FAILED', {
          elapsedMs: Math.round(performance.now() - startedAt),
          url,
          status: error?.status,
          statusText: error?.statusText,
          message: error?.message,
          responseBody: error?.error
        })
      })
    );
  }

  getFriendRequests(): Observable<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }> {
    const url = `${this.baseUrl}/me/friend-requests`;
    const startedAt = performance.now();
    console.info('[FriendRequests] GET', { url, tokenPresent: this.hasToken() });
    return this.http.get<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }>(url, { headers: this.authHeaders() }).pipe(
      timeout(12000),
      tap({
        next: (body) => console.info('[FriendRequests] SUCCESS', {
          elapsedMs: Math.round(performance.now() - startedAt),
          incoming: body.incoming?.length ?? 0,
          outgoing: body.outgoing?.length ?? 0
        }),
        error: (error) => console.error('[FriendRequests] FAILED', {
          elapsedMs: Math.round(performance.now() - startedAt),
          url,
          status: error?.status,
          statusText: error?.statusText,
          message: error?.message,
          responseBody: error?.error
        })
      })
    );
  }

  sendFriendRequest(friendCode: string): Observable<{ message: string; friendshipStatus?: 'friends' | 'outgoing' }> {
    const code = String(friendCode || '').trim();
    const url = `${this.baseUrl}/me/friend-requests`;
    const startedAt = performance.now();
    console.info('[FriendRequest] POST', {
      url,
      friendCode: code,
      tokenPresent: this.hasToken(),
      frontendOrigin: window.location.origin
    });

    return this.http
      .post<{ message: string; friendshipStatus?: 'friends' | 'outgoing' }>(url, { friendCode: code }, { headers: this.authHeaders() })
      .pipe(
        timeout(12000),
        tap({
          next: (body) => console.info('[FriendRequest] SUCCESS', {
            elapsedMs: Math.round(performance.now() - startedAt),
            friendCode: code,
            body
          }),
          error: (error) => console.error('[FriendRequest] FAILED', {
            elapsedMs: Math.round(performance.now() - startedAt),
            friendCode: code,
            url,
            name: error?.name,
            status: error?.status,
            statusText: error?.statusText,
            message: error?.message,
            responseBody: error?.error
          })
        })
      );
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

  private hasToken(): boolean {
    return Boolean(localStorage.getItem('authToken') || localStorage.getItem('token'));
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
