import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { FriendRequest, FriendSummary, PublicProfile } from '../../models/profile.model';
import { AuthService } from '../../services/auth.service';
import { ProfileService } from '../../services/profile.service';

type ProfileTab = 'public' | 'account' | 'lessons' | 'classes' | 'friends';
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
  private readonly cdr = inject(ChangeDetectorRef);

  readonly user = this.authService.getStoredUser();
  readonly avatarOptions = ['avatar-1', 'avatar-2', 'avatar-3', 'avatar-4'];
  activeTab: ProfileTab = 'public';
  activeFriendsTab: FriendsTab = 'friends';
  readonly profile = signal<PublicProfile | null>(null);
  readonly friends = signal<FriendSummary[]>([]);
  readonly incomingRequests = signal<FriendRequest[]>([]);
  readonly outgoingRequests = signal<FriendRequest[]>([]);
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
      next: ({ profile }) => this.profile.set(profile),
      error: (error) => this.profileMessage = error.error?.message || 'Profile could not be loaded.'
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
