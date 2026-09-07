import { CommonModule } from '@angular/common';
import { Component, computed, inject, OnDestroy, signal } from '@angular/core';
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
export class LessonComponent implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly lessonService = inject(LessonService);
  private readonly lessonId: number;
  private timerHandle: ReturnType<typeof setInterval> | null = null;

  readonly lesson = signal<Lesson | null>(null);
  readonly loading = signal(true);
  readonly errorMessage = signal('');
  readonly currentQuestionIndex = signal(0);
  readonly selectedAnswers = signal<Record<number, number>>({});
  readonly submitted = signal(false);
  readonly submitting = signal(false);
  readonly result = signal<LessonResult | null>(null);
  readonly quizStarted = signal(false);
  readonly startingQuiz = signal(false);
  readonly timedSessionId = signal<number | null>(null);
  readonly remainingSeconds = signal<number | null>(null);
  readonly timedOut = signal(false);

  readonly currentQuestion = computed(() => this.lesson()?.questions[this.currentQuestionIndex()] ?? null);
  readonly totalPoints = computed(() => this.lesson()?.questions.reduce((sum, question) => sum + question.points, 0) ?? 0);
  readonly allQuestionsAnswered = computed(() => {
    const lesson = this.lesson();
    if (!lesson) return false;
    return lesson.questions.every((_question, index) => this.selectedAnswers()[index] !== undefined);
  });
  readonly timerText = computed(() => {
    const seconds = this.remainingSeconds();
    if (seconds === null) return '';
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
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

  ngOnDestroy(): void {
    this.stopTimer();
  }

  startQuiz(): void {
    const lesson = this.lesson();
    if (!lesson || lesson.attemptsRemaining <= 0 || this.startingQuiz() || this.quizStarted()) return;

    this.errorMessage.set('');
    this.timedOut.set(false);

    if (lesson.timeLimitMinutes === null) {
      this.quizStarted.set(true);
      return;
    }

    this.startingQuiz.set(true);
    this.lessonService.startTimedAttempt(this.lessonId).subscribe({
      next: ({ session }) => {
        this.timedSessionId.set(session.id);
        this.remainingSeconds.set(session.remainingSeconds);
        this.quizStarted.set(true);
        this.startingQuiz.set(false);
        this.startTimer();
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'The timed quiz could not be started.');
        this.startingQuiz.set(false);
      }
    });
  }

  selectAnswer(optionIndex: number): void {
    if (!this.quizStarted() || this.submitted() || this.submitting() || this.timedOut()) return;
    this.selectedAnswers.update((answers) => ({ ...answers, [this.currentQuestionIndex()]: optionIndex }));
  }

  previousQuestion(): void {
    this.currentQuestionIndex.update((index) => Math.max(0, index - 1));
  }

  nextQuestion(): void {
    const lastIndex = (this.lesson()?.questions.length ?? 1) - 1;
    this.currentQuestionIndex.update((index) => Math.min(lastIndex, index + 1));
  }

  submitLesson(forceTimeout = false): void {
    const lesson = this.lesson();
    if (!lesson || !this.quizStarted() || lesson.attemptsRemaining <= 0 || this.submitting() || this.submitted()) return;
    if (!forceTimeout && !this.allQuestionsAnswered()) return;

    const answers = lesson.questions.map((_question, index) => this.selectedAnswers()[index] ?? -1);
    this.submitting.set(true);
    this.errorMessage.set('');
    this.stopTimer();

    this.lessonService.submitAttempt(this.lessonId, answers, this.timedSessionId() ?? undefined).subscribe({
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
    this.stopTimer();
    this.selectedAnswers.set({});
    this.currentQuestionIndex.set(0);
    this.result.set(null);
    this.submitted.set(false);
    this.timedOut.set(false);
    this.timedSessionId.set(null);
    this.remainingSeconds.set(null);
    this.errorMessage.set('');

    const lesson = this.lesson();
    this.quizStarted.set(lesson?.lessonType === 'quiz' && lesson.timeLimitMinutes === null);
  }

  private startTimer(): void {
    this.stopTimer();
    this.timerHandle = setInterval(() => {
      const next = Math.max(0, (this.remainingSeconds() ?? 0) - 1);
      this.remainingSeconds.set(next);
      if (next === 0) {
        this.timedOut.set(true);
        this.stopTimer();
        this.submitLesson(true);
      }
    }, 1000);
  }

  private stopTimer(): void {
    if (this.timerHandle !== null) {
      clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  }

  private loadLesson(): void {
    this.lessonService.getLesson(this.lessonId).subscribe({
      next: ({ lesson }) => {
        this.lesson.set(lesson);
        this.quizStarted.set(lesson.lessonType === 'quiz' && lesson.timeLimitMinutes === null);
        this.loading.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'The lesson could not be loaded.');
        this.loading.set(false);
      }
    });
  }
}
