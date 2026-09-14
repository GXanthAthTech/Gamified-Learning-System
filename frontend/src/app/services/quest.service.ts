import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { QuestBoard, QuestClaimResult } from '../models/quest.model';

@Injectable({ providedIn: 'root' })
export class QuestService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl.replace(/\/$/, '')}/api/quests`;

  getBoard(): Observable<QuestBoard> {
    return this.http.get<QuestBoard>(this.baseUrl, { headers: this.authHeaders() });
  }

  claimReward(code: string): Observable<QuestClaimResult> {
    return this.http.post<QuestClaimResult>(
      `${this.baseUrl}/${encodeURIComponent(code)}/claim`,
      {},
      { headers: this.authHeaders() }
    );
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
