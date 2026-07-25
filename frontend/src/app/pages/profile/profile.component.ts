import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';

import { AuthService } from '../../services/auth.service';

type ProfileTab = 'account' | 'lessons' | 'classes';

interface LessonItem {
  id: number;
  title: string;
  status: string;
}

interface ClassItem {
  id: number;
  name: string;
  role: string;
}

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, MatButtonModule],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.css'
})
export class ProfileComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  readonly user = this.authService.getStoredUser();
  activeTab: ProfileTab = 'account';
  isDeletingAccount = false;
  accountMessage = '';

  lessons: LessonItem[] = [];
  classes: ClassItem[] = [];

  get initials(): string {
    const name = this.user?.displayName?.trim();

    if (!name) {
      return 'U';
    }

    const parts = name.split(/\s+/).slice(0, 2);
    return parts.map((part) => part[0]).join('').toUpperCase();
  }

  setActiveTab(tab: ProfileTab): void {
    this.activeTab = tab;
  }

  leaveClass(classId: number): void {
    this.classes = this.classes.filter((classItem) => classItem.id !== classId);
  }

  deleteAccount(): void {
    const confirmed = window.confirm(
      'Are you sure you want to delete your account? This cannot be undone.'
    );

    if (!confirmed) {
      return;
    }

    this.isDeletingAccount = true;
    this.accountMessage = '';

    this.authService.deleteAccount().subscribe({
      next: () => {
        this.authService.logout();
        this.router.navigate(['/']);
      },
      error: (error) => {
        this.isDeletingAccount = false;
        this.accountMessage = error.error?.message || 'Account deletion failed. Please try again.';
      }
    });
  }
}
