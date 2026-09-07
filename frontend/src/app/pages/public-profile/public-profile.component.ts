import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PublicProfile } from '../../models/profile.model';
import { ProfileService } from '../../services/profile.service';

@Component({
  selector: 'app-public-profile',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './public-profile.component.html',
  styleUrl: './public-profile.component.css'
})
export class PublicProfileComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly cdr = inject(ChangeDetectorRef);
  readonly profileService = inject(ProfileService);
  profile: PublicProfile | null = null;
  isLoading = true;
  message = '';

  ngOnInit(): void {
    const friendCode = this.route.snapshot.paramMap.get('friendCode') || '';
    this.profileService.getPublicProfile(friendCode).subscribe({
      next: ({ profile }) => {
        this.profile = profile;
        this.isLoading = false;
        this.cdr.markForCheck();
      },
      error: (error) => {
        this.message = error.error?.message || 'Profile could not be loaded.';
        this.isLoading = false;
        this.cdr.markForCheck();
      }
    });
  }
}
