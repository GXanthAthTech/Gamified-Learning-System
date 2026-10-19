import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';

import { DifficultyTrack, DifficultyTrackCode } from '../../models/difficulty-track.model';
import { LessonStatus, LessonSummary } from '../../models/lesson.model';
import { AuthService } from '../../services/auth.service';
import { DifficultyTrackService } from '../../services/difficulty-track.service';
import { LessonService } from '../../services/lesson.service';

type ArchiveFilter = 'all' | 'active' | 'archived';
type ProgressFilter = 'all' | 'not-started' | 'in-progress' | 'completed';
type LessonsTab = 'lessons' | 'difficulty';

@Component({
  selector: 'app-my-lessons',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatButtonModule],
  templateUrl: './my-lessons.component.html',
  styleUrl: './my-lessons.component.css'
})
export class MyLessonsComponent {
  private readonly lessonService = inject(LessonService);
  private readonly difficultyTrackService = inject(DifficultyTrackService);
  private readonly authService = inject(AuthService);

  readonly lessons = signal<LessonSummary[]>([]);
  readonly loading = signal(true);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly busyLessonId = signal<number | null>(null);
  readonly expandedLessonId = signal<number | null>(null);

  readonly activeTab = signal<LessonsTab>('lessons');
  readonly difficultyTracks = signal<DifficultyTrack[]>([]);
  readonly tracksLoading = signal(false);
  readonly busyTrackCode = signal<DifficultyTrackCode | null>(null);
  readonly isTeacher = computed(() => this.authService.isTeacher());

  readonly searchTerm = signal('');
  readonly archiveFilter = signal<ArchiveFilter>('all');
  readonly progressFilter = signal<ProgressFilter>('all');
  readonly pageSize = signal(10);
  readonly currentPage = signal(1);

  readonly filteredLessons = computed(() => {
    const query = this.searchTerm().trim().toLowerCase();
    const archive = this.archiveFilter();
    const progress = this.progressFilter();

    return this.lessons().filter((lesson) => {
      const matchesQuery =
        !query ||
        lesson.title.toLowerCase().includes(query) ||
        lesson.description.toLowerCase().includes(query) ||
        this.ticketKey(lesson).toLowerCase().includes(query);

      const matchesArchive = archive === 'all' || lesson.status === archive;

      const matchesProgress =
        progress === 'all' ||
        (progress === 'not-started' && lesson.attemptsUsed === 0) ||
        (progress === 'in-progress' && lesson.attemptsUsed > 0 && lesson.attemptsRemaining > 0) ||
        (progress === 'completed' && lesson.attemptsUsed > 0);

      return matchesQuery && matchesArchive && matchesProgress;
    });
  });

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredLessons().length / this.pageSize()))
  );

  readonly pagedLessons = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    const start = (page - 1) * this.pageSize();
    return this.filteredLessons().slice(start, start + this.pageSize());
  });

  readonly firstVisibleItem = computed(() =>
    this.filteredLessons().length === 0 ? 0 : (this.currentPage() - 1) * this.pageSize() + 1
  );

  readonly lastVisibleItem = computed(() =>
    Math.min(this.currentPage() * this.pageSize(), this.filteredLessons().length)
  );

  constructor() {
    this.loadLessons();
    if (!this.authService.isTeacher()) this.loadDifficultyTracks();
  }

  setTab(tab: LessonsTab): void {
    if (tab === 'difficulty' && this.authService.isTeacher()) return;
    this.activeTab.set(tab);
    this.clearMessages();
    if (tab === 'difficulty' && this.difficultyTracks().length === 0 && !this.tracksLoading()) {
      this.loadDifficultyTracks();
    }
  }

  enroll(track: DifficultyTrack): void {
    if (track.enrolled || this.busyTrackCode() !== null) return;

    this.clearMessages();
    this.busyTrackCode.set(track.code);
    this.difficultyTrackService.enroll(track.code).subscribe({
      next: (response) => {
        this.difficultyTracks.update((tracks) =>
          tracks.map((item) =>
            item.code === track.code
              ? { ...item, enrolled: true, enrolledAt: response.track.enrolledAt }
              : item
          )
        );
        this.successMessage.set(response.message);
        this.busyTrackCode.set(null);
        this.loadLessons(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'The difficulty track could not be enrolled.');
        this.busyTrackCode.set(null);
      }
    });
  }

  updateSearch(value: string): void {
    this.searchTerm.set(value);
    this.resetPage();
  }

  updateArchiveFilter(value: ArchiveFilter): void {
    this.archiveFilter.set(value);
    this.resetPage();
  }

  updateProgressFilter(value: ProgressFilter): void {
    this.progressFilter.set(value);
    this.resetPage();
  }

  updatePageSize(value: number): void {
    this.pageSize.set(Number(value));
    this.resetPage();
  }

  previousPage(): void {
    this.currentPage.update((page) => Math.max(1, page - 1));
  }

  nextPage(): void {
    this.currentPage.update((page) => Math.min(this.totalPages(), page + 1));
  }

  toggleExpanded(lessonId: number): void {
    this.expandedLessonId.update((current) => (current === lessonId ? null : lessonId));
  }

  setStatus(lesson: LessonSummary, status: LessonStatus): void {
    if (lesson.status === status || this.busyLessonId() !== null) return;

    this.clearMessages();
    this.busyLessonId.set(lesson.id);

    this.lessonService.updateLessonStatus(lesson.id, status).subscribe({
      next: (response) => {
        this.lessons.update((items) =>
          items.map((item) =>
            item.id === lesson.id
              ? { ...item, status: response.lesson.status, updatedAt: response.lesson.updatedAt }
              : item
          )
        );
        this.successMessage.set(response.message);
        this.busyLessonId.set(null);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Lesson could not be updated.');
        this.busyLessonId.set(null);
      }
    });
  }

  deleteLesson(lesson: LessonSummary): void {
    const confirmed = window.confirm(
      `Delete "${lesson.title}"? Its questions and saved attempts will also be removed.`
    );

    if (!confirmed || this.busyLessonId() !== null) return;

    this.clearMessages();
    this.busyLessonId.set(lesson.id);

    this.lessonService.deleteLesson(lesson.id).subscribe({
      next: (response) => {
        this.lessons.update((items) => items.filter((item) => item.id !== lesson.id));
        if (this.expandedLessonId() === lesson.id) this.expandedLessonId.set(null);
        this.successMessage.set(response.message);
        this.busyLessonId.set(null);
        this.ensureValidPage();
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Lesson could not be deleted.');
        this.busyLessonId.set(null);
      }
    });
  }

  ticketKey(lesson: LessonSummary): string {
    return `LES-${String(lesson.id).padStart(3, '0')}`;
  }

  progressLabel(lesson: LessonSummary): string {
    if (lesson.attemptsUsed === 0) return 'Not started';
    if (lesson.attemptsRemaining === 0) return 'Attempts used';
    return 'In progress';
  }

  private loadLessons(showLoading = true): void {
    if (showLoading) this.loading.set(true);
    this.lessonService.listLessons().subscribe({
      next: ({ lessons }) => {
        this.lessons.set(lessons);
        this.loading.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Lessons could not be loaded.');
        this.loading.set(false);
      }
    });
  }

  private loadDifficultyTracks(): void {
    this.tracksLoading.set(true);
    this.difficultyTrackService.listTracks().subscribe({
      next: ({ tracks }) => {
        this.difficultyTracks.set(tracks);
        this.tracksLoading.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Difficulty tracks could not be loaded.');
        this.tracksLoading.set(false);
      }
    });
  }

  private resetPage(): void {
    this.currentPage.set(1);
  }

  private ensureValidPage(): void {
    if (this.currentPage() > this.totalPages()) this.currentPage.set(this.totalPages());
  }

  private clearMessages(): void {
    this.errorMessage.set('');
    this.successMessage.set('');
  }
}
