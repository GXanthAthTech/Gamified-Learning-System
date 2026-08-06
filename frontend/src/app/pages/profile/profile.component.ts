import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { PublicProfile } from '../../models/profile.model';
import { AuthService } from '../../services/auth.service';
import { ProfileService } from '../../services/profile.service';

type ProfileTab = 'public' | 'account' | 'lessons' | 'classes';
interface LessonItem { id: number; title: string; status: string; }
interface ClassItem { id: number; name: string; role: string; }

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, MatButtonModule, RouterLink],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.css'
})
export class ProfileComponent implements OnInit {
  private readonly authService = inject(AuthService);
  readonly profileService = inject(ProfileService);
  private readonly router = inject(Router);

  readonly user = this.authService.getStoredUser();
  readonly avatarOptions = ['avatar-1', 'avatar-2', 'avatar-3', 'avatar-4'];
  activeTab: ProfileTab = 'public';
  readonly profile = signal<PublicProfile | null>(null);
  friendSearch = '';
  profileMessage = '';
  isSavingAvatar = false;
  isDeletingAccount = false;
  accountMessage = '';
  lessons: LessonItem[] = [];
  classes: ClassItem[] = [];

  ngOnInit(): void { this.loadProfile(); }

  setActiveTab(tab: ProfileTab): void { this.activeTab = tab; }

  selectAvatar(avatarKey: string): void {
    if (this.isSavingAvatar || this.profile()?.avatarKey === avatarKey) return;
    this.isSavingAvatar = true;
    this.profileMessage = '';
    this.profileService.updateAvatar(avatarKey).subscribe({
      next: ({ profile }) => {
        this.profile.set(profile);
        this.isSavingAvatar = false;
        this.profileMessage = 'Avatar updated.';
      },
      error: (error) => { this.isSavingAvatar = false; this.profileMessage = error.error?.message || 'Avatar could not be updated.'; }
    });
  }

  findProfile(): void {
    const code = this.friendSearch.trim();
    if (!/^1\d{7}$/.test(code)) {
      this.profileMessage = 'Enter an eight-digit PC friend code beginning with 1.';
      return;
    }
    this.router.navigate(['/profiles', code]);
  }

  leaveClass(classId: number): void { this.classes = this.classes.filter((item) => item.id !== classId); }

  deleteAccount(): void {
    if (!window.confirm('Are you sure you want to delete your account? This cannot be undone.')) return;
    this.isDeletingAccount = true;
    this.accountMessage = '';
    this.authService.deleteAccount().subscribe({
      next: () => { this.authService.logout(); this.router.navigate(['/']); },
      error: (error) => { this.isDeletingAccount = false; this.accountMessage = error.error?.message || 'Account deletion failed. Please try again.'; }
    });
  }

  private loadProfile(): void {
    this.profileService.getMyProfile().subscribe({
      next: ({ profile }) => { this.profile.set(profile); },
      error: (error) => { this.profileMessage = error.error?.message || 'Profile could not be loaded.'; }
    });
  }
}
