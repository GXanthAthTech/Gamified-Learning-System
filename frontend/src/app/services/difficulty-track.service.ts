import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';
import { DifficultyTrack, DifficultyTrackCode } from '../models/difficulty-track.model';

@Injectable({ providedIn: 'root' })
export class DifficultyTrackService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl.replace(/\/$/, '')}/api/difficulty-tracks`;

  listTracks(): Observable<{ tracks: DifficultyTrack[] }> {
    return this.http.get<{ tracks: DifficultyTrack[] }>(this.baseUrl, {
      headers: this.authHeaders()
    });
  }

  enroll(code: DifficultyTrackCode): Observable<{
    message: string;
    track: { code: DifficultyTrackCode; name: string; enrolled: boolean; enrolledAt: string | null };
    lessonsAdded: number;
  }> {
    return this.http.post<{
      message: string;
      track: { code: DifficultyTrackCode; name: string; enrolled: boolean; enrolledAt: string | null };
      lessonsAdded: number;
    }>(`${this.baseUrl}/${code}/enroll`, {}, { headers: this.authHeaders() });
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
