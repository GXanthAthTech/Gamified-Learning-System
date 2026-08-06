import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { PublicProfile } from '../models/profile.model';

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = 'http://localhost:3000/api/profiles';

  getMyProfile(): Observable<{ profile: PublicProfile; viewerAccountType?: 'student' | 'teacher' }> {
    return this.http.get<{ profile: PublicProfile }>(`${this.baseUrl}/me`, { headers: this.authHeaders() });
  }

  getPublicProfile(friendCode: string): Observable<{ profile: PublicProfile; viewerAccountType?: 'student' | 'teacher' }> {
    return this.http.get<{ profile: PublicProfile }>(`${this.baseUrl}/${friendCode}`, { headers: this.authHeaders() });
  }

  updateAvatar(avatarKey: string): Observable<{ message: string; profile: PublicProfile }> {
    return this.http.patch<{ message: string; profile: PublicProfile }>(
      `${this.baseUrl}/me/avatar`,
      { avatarKey },
      { headers: this.authHeaders() }
    );
  }

  avatarUrl(avatarKey: string): string {
    return `assets/avatars/${avatarKey}.png`;
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
