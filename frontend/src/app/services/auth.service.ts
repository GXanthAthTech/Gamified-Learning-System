import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';

export interface RegisterPayload {
  displayName: string;
  email: string;
  password: string;
  acceptedEula: boolean;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface AuthUser {
  id: number;
  displayName: string;
  email: string;
  role?: string;
}

export interface AuthResponse {
  message: string;
  token?: string;
  accessToken?: string;
  user: AuthUser;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api/auth`;
  private readonly currentUserSignal = signal<AuthUser | null>(this.readStoredUser());
  private readonly handlePageExit = () => this.clearStoredSession();

  readonly currentUser = computed(() => this.currentUserSignal());

  constructor() {
    // Authentication is intentionally page-session scoped for user testing
    // pagehide fires when  document is actually left/closed (and on reload),
    // but not during Angular's normal client-side route changes
    window.addEventListener('pagehide', this.handlePageExit);
  }

  // Create student account and return authentication response
  register(payload: RegisterPayload): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.baseUrl}/register`, payload);
  }

  // Authenticate user and store returned session
  login(payload: LoginPayload): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.baseUrl}/login`, payload).pipe(
      tap((response) => {
        const token = response.token || response.accessToken;

        if (!token || !response.user) {
          throw new Error('The backend login response did not include the expected token and user data.');
        }

        this.storeSession(token, response.user);
      })
    );
  }

  deleteAccount(): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/account`, {
      headers: new HttpHeaders({
        Authorization: `Bearer ${this.getToken() || ''}`
      })
    });
  }

  isLoggedIn(): boolean {
    return Boolean(this.getToken() && this.currentUserSignal());
  }

  isTeacher(): boolean {
    return this.currentUserSignal()?.role === 'teacher';
  }

  getStoredUser(): AuthUser | null {
    return this.currentUserSignal();
  }

  // Clear stored credentials and current session
  logout(): void {
    this.clearStoredSession();
  }

  // Remove session values from storage and local state
  private clearStoredSession(): void {
    localStorage.removeItem('authToken');
    localStorage.removeItem('authUser');

    // Remove keys used by earlier project versions as well, so old sessions do not interfere
    localStorage.removeItem('token');
    localStorage.removeItem('user');

    this.currentUserSignal.set(null);
  }

  // Save token and user information for future requests
  private storeSession(token: string, user: AuthUser): void {
    localStorage.setItem('authToken', token);
    localStorage.setItem('authUser', JSON.stringify(user));

    // Keep the older key names in sync while the project is still changing
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));

    this.currentUserSignal.set(user);
  }

  private getToken(): string | null {
    return localStorage.getItem('authToken') || localStorage.getItem('token');
  }

  // Restore user data from saved session when valid
  private readStoredUser(): AuthUser | null {
    const storedUser = localStorage.getItem('authUser') || localStorage.getItem('user');

    if (!storedUser) {
      return null;
    }

    try {
      return JSON.parse(storedUser) as AuthUser;
    } catch {
      localStorage.removeItem('authUser');
      localStorage.removeItem('user');
      return null;
    }
  }
}
