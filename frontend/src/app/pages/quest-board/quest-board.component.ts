import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';

import { QuestItem } from '../../models/quest.model';
import { QuestService } from '../../services/quest.service';

@Component({
  selector: 'app-quest-board',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatCardModule],
  templateUrl: './quest-board.component.html',
  styleUrl: './quest-board.component.css'
})
export class QuestBoardComponent {
  private readonly questService = inject(QuestService);

  readonly daily = signal<QuestItem[]>([]);
  readonly weekly = signal<QuestItem[]>([]);
  readonly permanent = signal<QuestItem[]>([]);
  readonly dailyReset = signal('');
  readonly weeklyReset = signal('');
  readonly loading = signal(true);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly claimingCode = signal<string | null>(null);

  constructor() {
    this.loadBoard();
  }

  progressPercent(quest: QuestItem): number {
    return Math.min(100, Math.round((quest.progress / Math.max(1, quest.target)) * 100));
  }

  claim(quest: QuestItem): void {
    if (!quest.completed || quest.claimed || this.claimingCode()) return;

    this.claimingCode.set(quest.code);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.questService.claimReward(quest.code).subscribe({
      next: ({ message }) => {
        this.successMessage.set(message);
        this.claimingCode.set(null);
        this.loadBoard(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Quest reward could not be claimed.');
        this.claimingCode.set(null);
      }
    });
  }

  private loadBoard(showLoader = true): void {
    if (showLoader) this.loading.set(true);
    this.questService.getBoard().subscribe({
      next: (board) => {
        this.daily.set(board.daily);
        this.weekly.set(board.weekly);
        this.permanent.set(board.permanent);
        this.dailyReset.set(board.dailyReset);
        this.weeklyReset.set(board.weeklyReset);
        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('Quest board could not be loaded.');
        this.loading.set(false);
      }
    });
  }
}
