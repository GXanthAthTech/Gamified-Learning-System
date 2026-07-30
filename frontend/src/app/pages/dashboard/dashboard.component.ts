import { CommonModule } from '@angular/common';
import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';

import { AuthService } from '../../services/auth.service';
import { DashboardSummary, LessonSummary, LessonUpload } from '../../models/lesson.model';
import { LessonService } from '../../services/lesson.service';
import { LessonLinkComponent } from '../../components/lesson-link/lesson-link.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatCardModule, LessonLinkComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css'
})
export class DashboardComponent {
  private readonly authService = inject(AuthService);
  private readonly lessonService = inject(LessonService);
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

  constructor() {
    this.loadDashboard();
  }

  openLessonPicker(): void {
    this.fileInput()?.nativeElement.click();
  }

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

  private loadDashboard(): void {
    this.lessonService.listLessons().subscribe({
      next: ({ lessons }) => {
        this.lessons.set(lessons.filter((lesson) => lesson.status === 'active'));
        this.loadingLessons.set(false);
      },
      error: () => {
        this.uploadError.set('Recent lessons could not be loaded.');
        this.loadingLessons.set(false);
      }
    });

    this.lessonService.getDashboardSummary().subscribe({
      next: ({ summary }) => this.summary.set(summary),
      error: () => this.uploadError.set('Dashboard progress could not be loaded.')
    });
  }
}
