import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { PowerUpInventory, PowerUpType } from '../models/powerup.model';

@Injectable({ providedIn: 'root' })
export class PowerupService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl.replace(/\/$/, '')}/api/powerups`;

  getInventory(): Observable<PowerUpInventory> {
    return this.http.get<PowerUpInventory>(this.baseUrl, { headers: this.authHeaders() });
  }

  activateShield(): Observable<{ message: string; inventory: PowerUpInventory }> {
    return this.http.post<{ message: string; inventory: PowerUpInventory }>(
      `${this.baseUrl}/shield/activate`, {}, { headers: this.authHeaders() }
    );
  }

  activateMultiplier(type: Extract<PowerUpType, 'xp_125' | 'xp_150' | 'xp_200'>): Observable<{ message: string; inventory: PowerUpInventory }> {
    return this.http.post<{ message: string; inventory: PowerUpInventory }>(
      `${this.baseUrl}/multiplier/activate`, { type }, { headers: this.authHeaders() }
    );
  }

  useRetry(attemptId: number): Observable<{ message: string; lessonId: number; inventory: PowerUpInventory }> {
    return this.http.post<{ message: string; lessonId: number; inventory: PowerUpInventory }>(
      `${this.baseUrl}/retry`, { attemptId }, { headers: this.authHeaders() }
    );
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
