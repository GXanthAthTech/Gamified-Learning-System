import { CommonModule } from '@angular/common';
import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';

import { AuthService } from '../../services/auth.service';
import { DashboardSummary, LessonSummary, LessonUpload } from '../../models/lesson.model';
import { LessonService } from '../../services/lesson.service';
import { LessonLinkComponent } from '../../components/lesson-link/lesson-link.component';
import { QuestItem } from '../../models/quest.model';
import { QuestService } from '../../services/quest.service';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink, MatButtonModule, MatCardModule, LessonLinkComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css'
})
export class DashboardComponent {
  private readonly authService = inject(AuthService);
  private readonly lessonService = inject(LessonService);
  private readonly questService = inject(QuestService);
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('lessonFileInput');

  readonly user = this.authService.getStoredUser();
  readonly lessons = signal<LessonSummary[]>([]);
  readonly summary = signal<DashboardSummary>({
    totalLessons: 0,
    lessonsCompleted: 0,
    quizPoints: 0,
    availablePoints: 0,
    overallProgress: 0,
    experiencePoints: 0,
    level: 0,
    experienceIntoLevel: 0,
    experienceToNextLevel: 1,
    experienceRequiredForNextLevel: 1,
    currentStreak: 0,
    longestStreak: 0,
    achievementCount: 0
  });
  readonly loadingLessons = signal(true);
  readonly uploadMessage = signal('');
  readonly uploadError = signal('');
  readonly uploading = signal(false);
  readonly dailyQuests = signal<QuestItem[]>([]);
  readonly loadingQuests = signal(true);
  readonly claimingQuest = signal<string | null>(null);
  readonly questMessage = signal('');
  readonly questError = signal('');

  constructor() {
    this.loadDashboard();
    this.loadDailyQuests();
  }

  openLessonPicker(): void {
    this.fileInput()?.nativeElement.click();
  }

  // Validate selected JSON lesson file before upload
  handleLessonFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.uploadMessage.set('');
    this.uploadError.set('');

    if (!file.name.toLowerCase().endsWith('.json')) {
      this.uploadError.set('Please select a JSON lesson file.');
      input.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const lesson = JSON.parse(String(reader.result)) as LessonUpload;
        this.uploading.set(true);
        this.lessonService.uploadLesson(lesson).subscribe({
          next: ({ lesson: createdLesson, message }) => {
            this.lessons.update((lessons) => [createdLesson, ...lessons]);
            this.summary.update((summary) => ({ ...summary, totalLessons: summary.totalLessons + 1 }));
            this.uploadMessage.set(message);
            this.uploading.set(false);
            input.value = '';
          },
          error: (error) => {
            const details = Array.isArray(error.error?.errors) ? ` ${error.error.errors.join(' ')}` : '';
            this.uploadError.set((error.error?.message || 'The lesson could not be uploaded.') + details);
            this.uploading.set(false);
            input.value = '';
          }
        });
      } catch {
        this.uploadError.set('The selected file is not valid JSON.');
        input.value = '';
      }
    };
    reader.onerror = () => {
      this.uploadError.set('The selected file could not be read.');
      input.value = '';
    };
    reader.readAsText(file);
  }

  questProgressPercent(quest: QuestItem): number {
    return Math.min(100, Math.round((quest.progress / Math.max(1, quest.target)) * 100));
  }

  // Claim reward for completed daily quest
  claimQuest(quest: QuestItem): void {
    if (!quest.completed || quest.claimed || this.claimingQuest()) return;

    this.claimingQuest.set(quest.code);
    this.questMessage.set('');
    this.questError.set('');

    this.questService.claimReward(quest.code).subscribe({
      next: ({ message }) => {
        this.questMessage.set(message);
        this.claimingQuest.set(null);
        this.loadDailyQuests(false);
        this.lessonService.getDashboardSummary().subscribe({
          next: ({ summary }) => this.summary.set(summary)
        });
      },
      error: (error) => {
        this.questError.set(error.error?.message || 'Quest reward could not be claimed.');
        this.claimingQuest.set(null);
      }
    });
  }

  // Load latest daily quests and progress
  private loadDailyQuests(showLoader = true): void {
    if (showLoader) this.loadingQuests.set(true);
    this.questService.getBoard().subscribe({
      next: (board) => {
        this.dailyQuests.set(board.daily);
        this.loadingQuests.set(false);
      },
      error: () => {
        this.questError.set('Daily quests could not be loaded.');
        this.loadingQuests.set(false);
      }
    });
  }

  // Fetch user dashboard summary and available lessons
  private loadDashboard(): void {
    this.lessonService.listLessons().subscribe({
      next: ({ lessons }) => {
        this.lessons.set(lessons.filter((lesson) => lesson.status === 'active'));
        this.loadingLessons.set(false);
      },
      error: () => {
        this.uploadError.set('Lessons could not be loaded.');
        this.loadingLessons.set(false);
      }
    });

    this.lessonService.getDashboardSummary().subscribe({
      next: ({ summary }) => this.summary.set(summary),
      error: () => this.uploadError.set('Dashboard progress could not be loaded.')
    });
  }
}
