import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CompetitionCreatePayload,
  CompetitionDetail,
  CompetitionLeaderboardEntry,
  CompetitionQuiz,
  CompetitionQuizResult,
  CompetitionSummary,
  CompetitionWinnerBadge,
  TeacherCompetitionQuiz
} from '../models/competition.model';

@Injectable({ providedIn: 'root' })
export class CompetitionService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl.replace(/\/$/, '')}/api/competitions`;

  listCompetitions(): Observable<{ accountType: string; currentLevel: number; competitions: CompetitionSummary[] }> {
    return this.http.get<{ accountType: string; currentLevel: number; competitions: CompetitionSummary[] }>(
      this.baseUrl,
      { headers: this.authHeaders() }
    );
  }

  getCompetition(id: number): Observable<{ accountType: string; currentLevel: number; competition: CompetitionDetail }> {
    return this.http.get<{ accountType: string; currentLevel: number; competition: CompetitionDetail }>(
      `${this.baseUrl}/${id}`,
      { headers: this.authHeaders() }
    );
  }

  getTeacherQuizzes(): Observable<{ quizzes: TeacherCompetitionQuiz[] }> {
    return this.http.get<{ quizzes: TeacherCompetitionQuiz[] }>(`${this.baseUrl}/teacher/quizzes`, {
      headers: this.authHeaders()
    });
  }

  getWinnerBadges(): Observable<{ badges: CompetitionWinnerBadge[] }> {
    return this.http.get<{ badges: CompetitionWinnerBadge[] }>(`${this.baseUrl}/teacher/winner-badges`, {
      headers: this.authHeaders()
    });
  }

  createCompetition(payload: CompetitionCreatePayload): Observable<{ message: string; competitionId: number }> {
    return this.http.post<{ message: string; competitionId: number }>(this.baseUrl, payload, {
      headers: this.authHeaders()
    });
  }

  joinCompetition(id: number): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/${id}/join`, {}, { headers: this.authHeaders() });
  }

  startCompetition(id: number): Observable<{ message: string; startedAt: string; effectiveDeadline: string }> {
    return this.http.post<{ message: string; startedAt: string; effectiveDeadline: string }>(
      `${this.baseUrl}/${id}/start`,
      {},
      { headers: this.authHeaders() }
    );
  }

  getLeaderboard(id: number): Observable<{ leaderboard: CompetitionLeaderboardEntry[] }> {
    return this.http.get<{ leaderboard: CompetitionLeaderboardEntry[] }>(`${this.baseUrl}/${id}/leaderboard`, {
      headers: this.authHeaders()
    });
  }

  getQuiz(competitionId: number, quizId: number): Observable<{ quiz: CompetitionQuiz }> {
    return this.http.get<{ quiz: CompetitionQuiz }>(`${this.baseUrl}/${competitionId}/quizzes/${quizId}`, {
      headers: this.authHeaders()
    });
  }

  submitQuiz(
    competitionId: number,
    quizId: number,
    answers: Array<number | null>,
    durationSeconds: number
  ): Observable<{ message: string; result: CompetitionQuizResult }> {
    return this.http.post<{ message: string; result: CompetitionQuizResult }>(
      `${this.baseUrl}/${competitionId}/quizzes/${quizId}/submit`,
      { answers, durationSeconds },
      { headers: this.authHeaders() }
    );
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
