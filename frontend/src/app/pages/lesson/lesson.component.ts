import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Lesson, LessonResult } from '../../models/lesson.model';
import { LessonService } from '../../services/lesson.service';
import { LessonNameComponent } from '../../components/lesson-name/lesson-name.component';

@Component({
  selector: 'app-lesson',
  standalone: true,
  imports: [CommonModule, RouterLink, MatButtonModule, MatCardModule, LessonNameComponent],
  templateUrl: './lesson.component.html',
  styleUrl: './lesson.component.css'
})
export class LessonComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly lessonService = inject(LessonService);
  private readonly lessonId: number;
  private attemptStartedAt = Date.now();

  readonly lesson = signal<Lesson | null>(null);
  readonly loading = signal(true);
  readonly errorMessage = signal('');
  readonly currentQuestionIndex = signal(0);
  readonly selectedAnswers = signal<Record<number, number>>({});
  readonly submitted = signal(false);
  readonly submitting = signal(false);
  readonly result = signal<LessonResult | null>(null);

  readonly currentQuestion = computed(() => this.lesson()?.questions[this.currentQuestionIndex()] ?? null);
  readonly totalPoints = computed(() => this.lesson()?.questions.reduce((sum, question) => sum + question.points, 0) ?? 0);
  readonly allQuestionsAnswered = computed(() => {
    const lesson = this.lesson();
    if (!lesson) return false;
    return lesson.questions.every((_question, index) => this.selectedAnswers()[index] !== undefined);
  });

  constructor() {
    this.lessonId = Number(this.route.snapshot.paramMap.get('id'));
    if (!Number.isInteger(this.lessonId)) {
      this.errorMessage.set('This lesson link is invalid.');
      this.loading.set(false);
      return;
    }
    this.loadLesson();
  }

  selectAnswer(optionIndex: number): void {
    if (this.submitted() || this.submitting()) return;
    this.selectedAnswers.update((answers) => ({ ...answers, [this.currentQuestionIndex()]: optionIndex }));
  }

  previousQuestion(): void {
    this.currentQuestionIndex.update((index) => Math.max(0, index - 1));
  }

  nextQuestion(): void {
    const lastIndex = (this.lesson()?.questions.length ?? 1) - 1;
    this.currentQuestionIndex.update((index) => Math.min(lastIndex, index + 1));
  }

  submitLesson(): void {
    const lesson = this.lesson();
    if (!lesson || !this.allQuestionsAnswered() || lesson.attemptsRemaining <= 0 || this.submitting()) return;

    const answers = lesson.questions.map((_question, index) => this.selectedAnswers()[index]);
    this.submitting.set(true);
    this.errorMessage.set('');

    const durationSeconds = Math.max(1, Math.round((Date.now() - this.attemptStartedAt) / 1000));
    this.lessonService.submitAttempt(this.lessonId, answers, durationSeconds).subscribe({
      next: ({ result }) => {
        this.result.set(result);
        this.submitted.set(true);
        this.submitting.set(false);
        this.lesson.update((current) => current ? {
          ...current,
          attemptsUsed: result.attemptsUsed,
          attemptsRemaining: result.attemptsRemaining,
          bestScore: Math.max(current.bestScore ?? 0, result.score),
          bestPercentage: Math.max(current.bestPercentage ?? 0, result.percentage)
        } : current);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'The lesson result could not be saved.');
        this.submitting.set(false);
      }
    });
  }

  restartLesson(): void {
    if ((this.lesson()?.attemptsRemaining ?? 0) <= 0) return;
    this.selectedAnswers.set({});
    this.currentQuestionIndex.set(0);
    this.result.set(null);
    this.submitted.set(false);
    this.errorMessage.set('');
    this.attemptStartedAt = Date.now();
  }

  private loadLesson(): void {
    this.lessonService.getLesson(this.lessonId).subscribe({
      next: ({ lesson }) => {
        this.lesson.set(lesson);
        this.attemptStartedAt = Date.now();
        this.loading.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'The lesson could not be loaded.');
        this.loading.set(false);
      }
    });
  }
}
