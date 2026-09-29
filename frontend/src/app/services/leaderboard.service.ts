import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { DailyFriendLeaderboards } from '../models/leaderboard.model';

@Injectable({ providedIn: 'root' })
export class LeaderboardService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api/leaderboards`;

  getDailyFriendLeaderboards(): Observable<DailyFriendLeaderboards> {
    return this.http.get<DailyFriendLeaderboards>(`${this.baseUrl}/daily-friends`, { headers: this.headers() });
  }

  exportDailyFriendLeaderboards(): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/daily-friends/export.csv`, {
      headers: this.headers(),
      responseType: 'blob'
    });
  }

  private headers(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
