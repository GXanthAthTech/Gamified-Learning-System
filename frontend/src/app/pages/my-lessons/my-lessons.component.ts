import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';

import { LessonStatus, LessonSummary } from '../../models/lesson.model';
import { LessonService } from '../../services/lesson.service';

type ArchiveFilter = 'all' | 'active' | 'archived';
type ProgressFilter = 'all' | 'not-started' | 'in-progress' | 'completed';

@Component({
  selector: 'app-my-lessons',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatButtonModule],
  templateUrl: './my-lessons.component.html',
  styleUrl: './my-lessons.component.css'
})
export class MyLessonsComponent {
  private readonly lessonService = inject(LessonService);

  readonly lessons = signal<LessonSummary[]>([]);
  readonly loading = signal(true);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly busyLessonId = signal<number | null>(null);
  readonly expandedLessonId = signal<number | null>(null);

  readonly searchTerm = signal('');
  readonly archiveFilter = signal<ArchiveFilter>('all');
  readonly progressFilter = signal<ProgressFilter>('all');
  readonly pageSize = signal(10);
  readonly currentPage = signal(1);

  readonly filteredLessons = computed(() => {
    const query = this.searchTerm().trim().toLowerCase();
    const archive = this.archiveFilter();
    const progress = this.progressFilter();

    return this.lessons()
      .filter((lesson) => {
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
      })
      .sort((a, b) => this.compareLessonsByOrder(a, b));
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

  // Remove lesson after confirmation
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

  private compareLessonsByOrder(a: LessonSummary, b: LessonSummary): number {
    const aOrder = this.lessonOrderNumber(a.title);
    const bOrder = this.lessonOrderNumber(b.title);

    if (aOrder !== null && bOrder !== null) {
      return aOrder - bOrder || a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
    }
    if (aOrder !== null) return -1;
    if (bOrder !== null) return 1;

    return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  }

  private lessonOrderNumber(title: string): number | null {
    const match = title.match(/^(?:quiz|test)\s*-.*-\s*(\d+)\s*$/i);
    if (!match) return null;

    const order = Number(match[1]);
    return Number.isFinite(order) ? order : null;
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
