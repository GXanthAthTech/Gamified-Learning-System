import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AttemptSession,
  DashboardSummary,
  Lesson,
  LessonResult,
  LessonStatus,
  LessonSummary,
  LessonUpload
} from '../models/lesson.model';

@Injectable({ providedIn: 'root' })
export class LessonService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api/lessons`;

  listLessons(): Observable<{ lessons: LessonSummary[] }> {
    return this.http.get<{ lessons: LessonSummary[] }>(this.baseUrl, {
      headers: this.authHeaders()
    });
  }

  getDashboardSummary(): Observable<{ summary: DashboardSummary }> {
    return this.http.get<{ summary: DashboardSummary }>(`${this.baseUrl}/dashboard-summary`, {
      headers: this.authHeaders()
    });
  }

  getLesson(id: number): Observable<{ lesson: Lesson }> {
    return this.http.get<{ lesson: Lesson }>(`${this.baseUrl}/${id}`, {
      headers: this.authHeaders()
    });
  }

  uploadLesson(lesson: LessonUpload): Observable<{ message: string; lesson: LessonSummary }> {
    return this.http.post<{ message: string; lesson: LessonSummary }>(this.baseUrl, lesson, {
      headers: this.authHeaders()
    });
  }

  updateLessonStatus(
    id: number,
    status: LessonStatus
  ): Observable<{ message: string; lesson: { id: number; status: LessonStatus; updatedAt: string } }> {
    return this.http.patch<{
      message: string;
      lesson: { id: number; status: LessonStatus; updatedAt: string };
    }>(`${this.baseUrl}/${id}/status`, { status }, { headers: this.authHeaders() });
  }

  deleteLesson(id: number): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/${id}`, {
      headers: this.authHeaders()
    });
  }

  startTimedAttempt(id: number): Observable<{ session: AttemptSession }> {
    return this.http.post<{ session: AttemptSession }>(
      `${this.baseUrl}/${id}/start`,
      {},
      { headers: this.authHeaders() }
    );
  }

  submitAttempt(id: number, answers: number[], sessionId?: number): Observable<{ message: string; result: LessonResult }> {
    return this.http.post<{ message: string; result: LessonResult }>(
      `${this.baseUrl}/${id}/attempts`,
      { answers, sessionId },
      { headers: this.authHeaders() }
    );
  }

  private authHeaders(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
