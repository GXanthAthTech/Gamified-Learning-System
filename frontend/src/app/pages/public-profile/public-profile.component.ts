import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FriendshipStatus, PublicProfile } from '../../models/profile.model';
import { ProfileService } from '../../services/profile.service';

@Component({ selector: 'app-public-profile', standalone: true, imports: [CommonModule, RouterLink, MatButtonModule], templateUrl: './public-profile.component.html', styleUrl: './public-profile.component.css' })
export class PublicProfileComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  readonly profileService = inject(ProfileService);
  profile: PublicProfile | null = null;
  friendshipStatus: FriendshipStatus = 'none';
  isLoading = true;
  isUpdatingFriend = false;
  message = '';
  friendMessage = '';

  ngOnInit(): void {
    console.info('[PublicProfile] component initialised', { url: window.location.href });
    this.load();
  }

  sendFriendRequest(): void {
    if (!this.profile || this.isUpdatingFriend) return;
    this.isUpdatingFriend = true; this.friendMessage = '';
    this.profileService.sendFriendRequest(this.profile.friendCode).subscribe({
      next: ({ message }) => { this.friendMessage = message; this.friendshipStatus = 'outgoing'; this.isUpdatingFriend = false; },
      error: (error) => { this.friendMessage = error.error?.message || 'Friend request could not be sent.'; this.isUpdatingFriend = false; }
    });
  }

  private load(): void {
    const friendCode = (this.route.snapshot.paramMap.get('friendCode') || '').trim();
    console.info('[PublicProfile] route friendCode:', friendCode);
    if (!/^1\d{7}$/.test(friendCode)) {
      console.error('[PublicProfile] invalid friend code in route:', friendCode);
      this.message = 'Invalid friend code in the profile URL.';
      this.isLoading = false;
      return;
    }

    this.profileService.getPublicProfile(friendCode).subscribe({
      next: ({ profile, friendshipStatus }) => {
        console.info('[PublicProfile] rendering profile', { profile, friendshipStatus });
        this.profile = profile;
        this.friendshipStatus = friendshipStatus;
        this.isLoading = false;
      },
      error: (error) => {
        console.error('[PublicProfile] load subscription error', error);
        this.message = error?.name === 'TimeoutError'
          ? 'Profile lookup timed out. Check the browser console and Railway backend logs for [ProfileSearch].'
          : error.error?.message || `Profile could not be loaded${error?.status ? ` (HTTP ${error.status})` : ''}.`;
        this.isLoading = false;
      }
    });
  }
}
