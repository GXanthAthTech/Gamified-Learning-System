import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subject, finalize, switchMap, takeUntil, timeout } from 'rxjs';
import { PublicProfile } from '../../models/profile.model';
import { ProfileService } from '../../services/profile.service';

@Component({
  selector: 'app-public-profile',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './public-profile.component.html',
  styleUrl: './public-profile.component.css'
})
export class PublicProfileComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly destroy$ = new Subject<void>();
  readonly profileService = inject(ProfileService);

  profile: PublicProfile | null = null;
  isLoading = true;
  message = '';

  ngOnInit(): void {
    this.route.paramMap
      .pipe(
        takeUntil(this.destroy$),
        switchMap((params) => {
          const friendCode = params.get('friendCode') || '';
          this.profile = null;
          this.message = '';
          this.isLoading = true;

          return this.profileService.getPublicProfile(friendCode).pipe(
            timeout(15000),
            finalize(() => { this.isLoading = false; })
          );
        })
      )
      .subscribe({
        next: ({ profile }) => { this.profile = profile; },
        error: (error) => {
          this.message = error.name === 'TimeoutError'
            ? 'Profile loading timed out. Please try again.'
            : error.error?.message || 'Profile could not be loaded.';
        }
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }
}
