import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { AssignableLesson, StudentAnalyticsData, StudentAnalyticsRange, StudentRecord, StudentTrackingData } from '../models/teacher.model';

@Injectable({ providedIn: 'root' })
export class TeacherService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api/teacher`;

  getLeaderboard(metric: 'level' | 'streak' | 'points'): Observable<{ students: StudentRecord[] }> {
    return this.http.get<{ students: StudentRecord[] }>(`${this.baseUrl}/leaderboard`, {
      headers: this.headers(), params: new HttpParams().set('metric', metric)
    });
  }

  exportLeaderboard(metric: 'level' | 'streak' | 'points'): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/leaderboard/export.csv`, {
      headers: this.headers(),
      params: new HttpParams().set('metric', metric),
      responseType: 'blob'
    });
  }

  getStudents(filters: { search: string; minLevel: number; sort: string; direction: 'asc' | 'desc' }): Observable<{ students: StudentRecord[] }> {
    let params = new HttpParams()
      .set('search', filters.search)
      .set('minLevel', filters.minLevel)
      .set('sort', filters.sort)
      .set('direction', filters.direction);
    return this.http.get<{ students: StudentRecord[] }>(`${this.baseUrl}/students`, { headers: this.headers(), params });
  }

  getStudentTracking(friendCode: string): Observable<{ tracking: StudentTrackingData }> {
    return this.http.get<{ tracking: StudentTrackingData }>(`${this.baseUrl}/students/${friendCode}/tracking`, { headers: this.headers() });
  }

  getStudentAnalytics(friendCode: string, range: StudentAnalyticsRange): Observable<{ analytics: StudentAnalyticsData }> {
    return this.http.get<{ analytics: StudentAnalyticsData }>(`${this.baseUrl}/students/${friendCode}/analytics`, {
      headers: this.headers(),
      params: new HttpParams().set('range', range)
    });
  }

  exportStudentData(friendCode: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/students/${friendCode}/export.csv`, {
      headers: this.headers(),
      responseType: 'blob'
    });
  }

  getStudentLessons(friendCode: string): Observable<{ lessons: AssignableLesson[] }> {
    return this.http.get<{ lessons: AssignableLesson[] }>(`${this.baseUrl}/students/${friendCode}/lessons`, { headers: this.headers() });
  }

  assignLesson(friendCode: string, lessonId: number): Observable<{ message: string }> {
    return this.http.put<{ message: string }>(`${this.baseUrl}/students/${friendCode}/lessons/${lessonId}`, {}, { headers: this.headers() });
  }

  removeLesson(friendCode: string, lessonId: number): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/students/${friendCode}/lessons/${lessonId}`, { headers: this.headers() });
  }

  private headers(): HttpHeaders {
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
