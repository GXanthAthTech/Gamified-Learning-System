import { CommonModule } from '@angular/common';
import { Component, effect, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatToolbarModule } from '@angular/material/toolbar';

import { AuthDialogComponent } from './components/auth-dialog/auth-dialog.component';
import { AuthService } from './services/auth.service';
import { MessageService } from './services/message.service';
import { SettingsService } from './services/settings.service';

@Component({
  selector: 'app-root',
  imports: [
    CommonModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatToolbarModule,
    MatButtonModule,
    MatDialogModule
  ],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  title = 'Gamified Learning Platform';

  // Inject services for dialogs, navigation, authentication and user settings
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly messageService = inject(MessageService);
  private readonly settingsService = inject(SettingsService);

  // Expose unread message count to  application template
  readonly messageUnreadCount = this.messageService.unreadCount;

  constructor() {
    // Start user-specific services post-login and clear them when user logs out
    effect(() => {
      if (this.authService.currentUser()) {
        this.messageService.startUnreadPolling();
        this.settingsService.loadSettings();
      } else {
        this.messageService.stopUnreadPolling();
        this.settingsService.resetForLogout();
      }
    });
  }

  // Check whether current user is authenticated
  isLoggedIn(): boolean {
    return this.authService.isLoggedIn();
  }

  // Check whether current user has teacher permissions
  isTeacher(): boolean {
    return this.authService.isTeacher();
  }

  // Direct logged-in users to dashboard and visitors to home page
  goToDashboardFromBrand(): void {
    if (this.authService.isLoggedIn()) {
      this.router.navigate(['/dashboard']);
      return;
    }

    this.router.navigate(['/']);
  }

  // Open authentication dialog in login mode
  openLoginDialog(): void {
    this.dialog.open(AuthDialogComponent, {
      data: { mode: 'login' },
      width: '480px',
      maxWidth: 'calc(100vw - 32px)',
      panelClass: 'auth-dialog-panel'
    });
  }

  // Open authentication dialog in registration mode
  openRegisterDialog(): void {
    this.dialog.open(AuthDialogComponent, {
      data: { mode: 'register' },
      width: '480px',
      maxWidth: 'calc(100vw - 32px)',
      panelClass: 'auth-dialog-panel'
    });
  }

  // End current session and return to the home page
  logout(): void {
    this.authService.logout();
    this.router.navigate(['/']);
  }
}
