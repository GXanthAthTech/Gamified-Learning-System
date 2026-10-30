import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DailyFastestClearEntry, DailyPointsEntry } from '../../models/leaderboard.model';
import { LeaderboardService } from '../../services/leaderboard.service';
import { ProfileService } from '../../services/profile.service';

@Component({ selector: 'app-daily-leaderboards', standalone: true, imports: [CommonModule, RouterLink], templateUrl: './daily-leaderboards.component.html', styleUrl: './daily-leaderboards.component.css' })
export class DailyLeaderboardsComponent implements OnInit {
  private readonly leaderboardService = inject(LeaderboardService);
  readonly profileService = inject(ProfileService);
  readonly points = signal<DailyPointsEntry[]>([]);
  readonly fastestClears = signal<DailyFastestClearEntry[]>([]);
  readonly loading = signal(true);
  readonly exporting = signal(false);
  readonly message = signal('');
  readonly exportMessage = signal('');
  readonly date = signal('');

  ngOnInit(): void {
    this.leaderboardService.getDailyFriendLeaderboards().subscribe({
      next: (data) => { this.points.set(data.points); this.fastestClears.set(data.fastestClears); this.date.set(data.date); this.loading.set(false); },
      error: (error) => { this.message.set(error.error?.message || 'Daily friend leaderboards could not be loaded.'); this.loading.set(false); }
    });
  }

  // Export daily friend leaderboard data as CSV
  exportCsv(): void {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportMessage.set('');
    this.leaderboardService.exportDailyFriendLeaderboards().subscribe({
      next: (blob) => {
        this.downloadBlob(blob, `friend-challenge-${this.date() || 'today'}.csv`);
        this.exporting.set(false);
      },
      error: () => {
        this.exportMessage.set('The leaderboard CSV could not be exported.');
        this.exporting.set(false);
      }
    });
  }

  formatDuration(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return minutes > 0 ? `${minutes}:${remainder.toString().padStart(2, '0')}` : `0:${remainder.toString().padStart(2, '0')}`;
  }

  // Trigger browser download for generated CSV file
  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}
