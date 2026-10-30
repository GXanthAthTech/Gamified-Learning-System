import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { DEFAULT_USER_SETTINGS, ThemePreference, UserSettings } from '../models/user-settings.model';

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${String(environment.apiUrl || '').replace(/\/+$/, '')}/api/profiles/me/settings`;
  private loading = false;

  readonly settings = signal<UserSettings>({ ...DEFAULT_USER_SETTINGS });
  readonly loaded = signal(false);

  constructor() {
    const cachedTheme = localStorage.getItem('uiTheme');
    if (cachedTheme === 'dark' || cachedTheme === 'light') {
      this.settings.update((current) => ({ ...current, theme: cachedTheme }));
      this.applyTheme(cachedTheme);
    } else {
      this.applyTheme('light');
    }
  }

  // Load saved preferences and apply active theme
  loadSettings(): void {
    if (this.loading) return;
    const token = this.token();
    if (!token) return;

    this.loading = true;
    this.http.get<{ settings: UserSettings }>(this.baseUrl, { headers: this.authHeaders() }).subscribe({
      next: ({ settings }) => {
        this.settings.set(settings);
        this.loaded.set(true);
        this.loading = false;
        this.applyTheme(settings.theme);
      },
      error: (error) => {
        console.error('[Settings] Could not load user settings', error);
        this.loaded.set(true);
        this.loading = false;
      }
    });
  }

  updateSettings(patch: Partial<UserSettings>): Observable<{ message: string; settings: UserSettings }> {
    return this.http.patch<{ message: string; settings: UserSettings }>(this.baseUrl, patch, {
      headers: this.authHeaders()
    }).pipe(
      tap(({ settings }) => {
        this.settings.set(settings);
        this.loaded.set(true);
        this.applyTheme(settings.theme);
      })
    );
  }

  // Reset account-specific preferences after logout
  resetForLogout(): void {
    this.loading = false;
    this.loaded.set(false);
    this.settings.set({ ...DEFAULT_USER_SETTINGS });
    localStorage.removeItem('uiTheme');
    this.applyTheme('light');
  }

  // Apply selected theme to document
  private applyTheme(theme: ThemePreference): void {
    document.documentElement.classList.toggle('dark-theme', theme === 'dark');
    document.documentElement.dataset['theme'] = theme;
    localStorage.setItem('uiTheme', theme);
  }

  private token(): string | null {
    return localStorage.getItem('authToken') || localStorage.getItem('token');
  }

  private authHeaders(): HttpHeaders {
    return new HttpHeaders({ Authorization: `Bearer ${this.token() || ''}` });
  }
}
