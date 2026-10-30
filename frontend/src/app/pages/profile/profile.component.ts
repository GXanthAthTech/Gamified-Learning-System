import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { FriendRequest, FriendSummary, PublicProfile } from '../../models/profile.model';
import { AuthService } from '../../services/auth.service';
import { ProfileService } from '../../services/profile.service';
import { PowerUpInventory, PowerUpType, RetryEligibleAttempt } from '../../models/powerup.model';
import { PowerupService } from '../../services/powerup.service';
import { SettingsService } from '../../services/settings.service';
import { FriendRequestMode, ThemePreference, UserSettings } from '../../models/user-settings.model';

type ProfileTab = 'public' | 'account' | 'inventory' | 'lessons' | 'classes' | 'friends' | 'settings';
type FriendsTab = 'friends' | 'requests';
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
  private readonly powerupService = inject(PowerupService);
  readonly settingsService = inject(SettingsService);
  private readonly cdr = inject(ChangeDetectorRef);

  readonly user = this.authService.getStoredUser();
  readonly avatarOptions = ['avatar-1', 'avatar-2', 'avatar-3', 'avatar-4'];
  activeTab: ProfileTab = 'public';
  activeFriendsTab: FriendsTab = 'friends';
  readonly profile = signal<PublicProfile | null>(null);
  readonly friends = signal<FriendSummary[]>([]);
  readonly incomingRequests = signal<FriendRequest[]>([]);
  readonly outgoingRequests = signal<FriendRequest[]>([]);
  readonly powerupInventory = signal<PowerUpInventory | null>(null);
  readonly inventoryLoading = signal(false);
  readonly inventoryMessage = signal('');
  readonly powerupAction = signal('');
  readonly userSettings = this.settingsService.settings;
  readonly settingsSaving = signal(false);
  readonly settingsMessage = signal('');
  friendSearch = '';
  profileMessage = '';
  friendsMessage = '';
  isSavingAvatar = false;
  isDeletingAccount = false;
  isLoadingFriends = false;
  isLoadingRequests = false;
  accountMessage = '';
  lessons: LessonItem[] = [];
  classes: ClassItem[] = [];

  ngOnInit(): void { this.loadProfile(); }

  setActiveTab(tab: ProfileTab): void {
    this.activeTab = tab;
    if (tab === 'friends') this.loadFriends();
    if (tab === 'inventory') this.loadPowerups();
    if (tab === 'settings' && !this.settingsService.loaded()) this.settingsService.loadSettings();
  }

  setFriendsTab(tab: FriendsTab): void {
    this.activeFriendsTab = tab;
    if (tab === 'friends') this.loadFriends(); else this.loadFriendRequests();
  }

  selectAvatar(avatarKey: string): void {
    if (this.isSavingAvatar || this.profile()?.avatarKey === avatarKey) return;
    this.isSavingAvatar = true;
    this.profileMessage = '';
    this.profileService.updateAvatar(avatarKey).subscribe({
      next: ({ profile }) => { this.profile.set(profile); this.isSavingAvatar = false; this.profileMessage = 'Avatar updated.'; },
      error: (error) => { this.isSavingAvatar = false; this.profileMessage = error.error?.message || 'Avatar could not be updated.'; }
    });
  }

  findProfile(): void {
    const code = this.friendSearch.trim();
    console.info('[ProfileSearch] Find profile clicked', { rawValue: this.friendSearch, normalizedCode: code });
    if (!/^1\d{7}$/.test(code)) {
      console.warn('[ProfileSearch] Friend code rejected by client validation', code);
      this.profileMessage = 'Enter an eight-digit PC friend code beginning with 1.';
      return;
    }
    this.profileMessage = '';
    this.router.navigate(['/profiles', code]).then((navigated) => {
      console.info('[ProfileSearch] Angular navigation result', { navigated, target: `/profiles/${code}`, currentUrl: this.router.url });
      if (!navigated) this.profileMessage = 'Could not navigate to that profile. Check the browser console.';
    }).catch((error) => {
      console.error('[ProfileSearch] Angular navigation failed', error);
      this.profileMessage = 'Could not navigate to that profile.';
    });
  }

  acceptRequest(requestId: number): void {
    this.friendsMessage = '';
    this.profileService.acceptFriendRequest(requestId).subscribe({
      next: ({ message }) => { this.friendsMessage = message; this.loadFriendRequests(); this.loadFriends(); },
      error: (error) => this.friendsMessage = error.error?.message || 'Friend request could not be accepted.'
    });
  }

  declineRequest(requestId: number): void {
    this.friendsMessage = '';
    this.profileService.removeFriendRequest(requestId).subscribe({
      next: ({ message }) => { this.friendsMessage = message; this.loadFriendRequests(); },
      error: (error) => this.friendsMessage = error.error?.message || 'Friend request could not be removed.'
    });
  }

  cancelRequest(requestId: number): void { this.declineRequest(requestId); }

  removeFriend(friend: FriendSummary): void {
    if (!window.confirm(`Remove ${friend.displayName} from your friends?`)) return;
    this.friendsMessage = '';
    this.profileService.removeFriend(friend.friendCode).subscribe({
      next: ({ message }) => { this.friendsMessage = message; this.loadFriends(); },
      error: (error) => this.friendsMessage = error.error?.message || 'Friend could not be removed.'
    });
  }

  powerupCount(type: PowerUpType): string {
    const state = this.powerupInventory();
    if (!state) return '—';
    if (state.isInfinite) return '∞';
    const counts: Record<PowerUpType, number> = {
      retry: state.inventory.retry,
      shield: state.inventory.shield,
      xp_125: state.inventory.xp125,
      xp_150: state.inventory.xp150,
      xp_200: state.inventory.xp200
    };
    return String(counts[type]);
  }

  canUse(type: PowerUpType): boolean {
    const state = this.powerupInventory();
    if (!state) return false;
    if (state.isInfinite) return true;
    const counts: Record<PowerUpType, number> = {
      retry: state.inventory.retry,
      shield: state.inventory.shield,
      xp_125: state.inventory.xp125,
      xp_150: state.inventory.xp150,
      xp_200: state.inventory.xp200
    };
    return counts[type] > 0;
  }

  activateShield(): void {
    const state = this.powerupInventory();
    if (!state || state.shieldActive || !this.canUse('shield') || this.powerupAction()) return;
    this.powerupAction.set('shield');
    this.inventoryMessage.set('');
    this.powerupService.activateShield().subscribe({
      next: ({ message, inventory }) => {
        this.powerupInventory.set(inventory);
        this.inventoryMessage.set(message);
        this.powerupAction.set('');
      },
      error: (error) => {
        this.inventoryMessage.set(error.error?.message || 'Shield could not be activated.');
        this.powerupAction.set('');
      }
    });
  }

  activateMultiplier(type: Extract<PowerUpType, 'xp_125' | 'xp_150' | 'xp_200'>): void {
    const state = this.powerupInventory();
    if (!state || state.activeMultiplier || !this.canUse(type) || this.powerupAction()) return;
    this.powerupAction.set(type);
    this.inventoryMessage.set('');
    this.powerupService.activateMultiplier(type).subscribe({
      next: ({ message, inventory }) => {
        this.powerupInventory.set(inventory);
        this.inventoryMessage.set(message);
        this.powerupAction.set('');
      },
      error: (error) => {
        this.inventoryMessage.set(error.error?.message || 'XP multiplier could not be activated.');
        this.powerupAction.set('');
      }
    });
  }

  useRetry(attempt: RetryEligibleAttempt): void {
    if (!this.canUse('retry') || this.powerupAction()) return;
    if (!window.confirm(`Use a Retry on ${attempt.lessonTitle}? The ${attempt.percentage}% result and its completion time will stop counting, and the attempt slot will be restored.`)) return;
    this.powerupAction.set(`retry-${attempt.attemptId}`);
    this.inventoryMessage.set('');
    this.powerupService.useRetry(attempt.attemptId).subscribe({
      next: ({ message, lessonId, inventory }) => {
        this.powerupInventory.set(inventory);
        this.inventoryMessage.set(message);
        this.powerupAction.set('');
        this.router.navigate(['/lessons', lessonId]);
      },
      error: (error) => {
        this.inventoryMessage.set(error.error?.message || 'Retry could not be used.');
        this.powerupAction.set('');
      }
    });
  }

  setTheme(theme: ThemePreference): void {
    if (this.userSettings().theme === theme || this.settingsSaving()) return;
    this.saveSettings({ theme });
  }

  setCompetitionNotificationsMuted(muted: boolean): void {
    if (this.userSettings().muteCompetitionNotifications === muted || this.settingsSaving()) return;
    this.saveSettings({ muteCompetitionNotifications: muted });
  }

  setTeacherNotificationsMuted(muted: boolean): void {
    if (this.userSettings().muteTeacherNotifications === muted || this.settingsSaving()) return;
    this.saveSettings({ muteTeacherNotifications: muted });
  }

  setFriendRequestMode(mode: FriendRequestMode): void {
    if (this.userSettings().friendRequestMode === mode || this.settingsSaving()) return;
    this.saveSettings({ friendRequestMode: mode });
  }

  leaveClass(classId: number): void { this.classes = this.classes.filter((item) => item.id !== classId); }

  // Confirm permanent deletion before requesting account removal
  deleteAccount(): void {
    if (!window.confirm('Are you sure you want to delete your account? This cannot be undone.')) return;
    this.isDeletingAccount = true;
    this.accountMessage = '';
    this.authService.deleteAccount().subscribe({
      next: () => { this.authService.logout(); this.router.navigate(['/']); },
      error: (error) => { this.isDeletingAccount = false; this.accountMessage = error.error?.message || 'Account deletion failed. Please try again.'; }
    });
  }

  // Save selected account preference changes
  private saveSettings(patch: Partial<UserSettings>): void {
    this.settingsSaving.set(true);
    this.settingsMessage.set('');
    this.settingsService.updateSettings(patch).subscribe({
      next: ({ message }) => {
        this.settingsMessage.set(message);
        this.settingsSaving.set(false);
      },
      error: (error) => {
        this.settingsMessage.set(error.error?.message || 'Settings could not be saved.');
        this.settingsSaving.set(false);
      }
    });
  }

  private loadProfile(): void {
    this.profileService.getMyProfile().subscribe({
      next: ({ profile }) => this.profile.set(profile),
      error: (error) => this.profileMessage = error.error?.message || 'Profile could not be loaded.'
    });
  }

  private loadPowerups(): void {
    this.inventoryLoading.set(true);
    this.inventoryMessage.set('');
    this.powerupService.getInventory().subscribe({
      next: (inventory) => {
        this.powerupInventory.set(inventory);
        this.inventoryLoading.set(false);
      },
      error: (error) => {
        this.inventoryMessage.set(error.error?.message || 'Power-up inventory could not be loaded.');
        this.inventoryLoading.set(false);
      }
    });
  }

  private loadFriends(): void {
    this.isLoadingFriends = true;
    this.friendsMessage = '';
    this.cdr.detectChanges();
    this.profileService.getFriends().subscribe({
      next: ({ friends }) => {
        console.info('[FriendsList] rendering friends', { count: friends.length, friends });
        this.friends.set(friends);
        this.isLoadingFriends = false;
        this.cdr.detectChanges();
      },
      error: (error) => {
        console.error('[FriendsList] component load failed', error);
        this.friendsMessage = error.error?.message || 'Friends could not be loaded.';
        this.isLoadingFriends = false;
        this.cdr.detectChanges();
      }
    });
  }

  // Load incoming and outgoing friend requests
  private loadFriendRequests(): void {
    this.isLoadingRequests = true;
    this.friendsMessage = '';
    this.cdr.detectChanges();
    this.profileService.getFriendRequests().subscribe({
      next: ({ incoming, outgoing }) => {
        console.info('[FriendRequests] rendering requests', { incoming: incoming.length, outgoing: outgoing.length });
        this.incomingRequests.set(incoming);
        this.outgoingRequests.set(outgoing);
        this.isLoadingRequests = false;
        this.cdr.detectChanges();
      },
      error: (error) => {
        console.error('[FriendRequests] component load failed', error);
        this.friendsMessage = error.error?.message || 'Friend requests could not be loaded.';
        this.isLoadingRequests = false;
        this.cdr.detectChanges();
      }
    });
  }
}
