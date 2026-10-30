import { CommonModule } from '@angular/common';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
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
  private attemptStartedAt = Date.now();
  private timerHandle: ReturnType<typeof setInterval> | null = null;

  readonly lesson = signal<Lesson | null>(null);
  readonly loading = signal(true);
  readonly errorMessage = signal('');
  readonly currentQuestionIndex = signal(0);
  readonly selectedAnswers = signal<Record<number, number>>({});
  readonly submitted = signal(false);
  readonly submitting = signal(false);
  readonly result = signal<LessonResult | null>(null);

  // Timed/guided lesson state. These names intentionally match the existing
  // lesson template that was added before the leaderboard work.
  readonly quizStarted = signal(false);
  readonly startingQuiz = signal(false);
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
    const minutesPart = Math.floor(seconds / 60);
    const secondsPart = seconds % 60;
    return `${minutesPart}:${secondsPart.toString().padStart(2, '0')}`;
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

  // Start assessment attempt and enable timer when required
  startQuiz(): void {
    const lesson = this.lesson();
    if (!lesson || lesson.attemptsRemaining <= 0 || this.quizStarted() || this.startingQuiz()) return;

    this.startingQuiz.set(true);
    this.errorMessage.set('');
    this.timedOut.set(false);
    this.selectedAnswers.set({});
    this.currentQuestionIndex.set(0);
    this.attemptStartedAt = Date.now();
    this.quizStarted.set(true);
    this.startingQuiz.set(false);

    this.startTimer(lesson.timeLimitMinutes);
  }

  selectAnswer(optionIndex: number): void {
    if (!this.quizStarted() || this.submitted() || this.submitting() || this.timedOut()) return;
    this.selectedAnswers.update((answers) => ({ ...answers, [this.currentQuestionIndex()]: optionIndex }));
  }

  previousQuestion(): void {
    if (this.timedOut()) return;
    this.currentQuestionIndex.update((index) => Math.max(0, index - 1));
  }

  nextQuestion(): void {
    if (this.timedOut()) return;
    const lastIndex = (this.lesson()?.questions.length ?? 1) - 1;
    this.currentQuestionIndex.update((index) => Math.min(lastIndex, index + 1));
  }

  // Submit answers once required questions have been completed
  submitLesson(): void {
    this.saveAttempt(false);
  }

  // Reset local answers for another permitted attempt
  restartLesson(): void {
    const lesson = this.lesson();
    if (!lesson || lesson.attemptsRemaining <= 0) return;

    this.stopTimer();
    this.selectedAnswers.set({});
    this.currentQuestionIndex.set(0);
    this.result.set(null);
    this.submitted.set(false);
    this.submitting.set(false);
    this.errorMessage.set('');
    this.timedOut.set(false);
    this.remainingSeconds.set(null);

    // Guided lessons and timed quizzes require the learner to explicitly start again.
    // Ordinary untimed quizzes start immediately
    const requiresStart = lesson.lessonType === 'guided' || !!lesson.timeLimitMinutes;
    this.quizStarted.set(!requiresStart);
    if (!requiresStart) this.attemptStartedAt = Date.now();
  }

  // Submit answers to backend, including automatic timeout submissions
  private saveAttempt(forceFromTimeout: boolean): void {
    const lesson = this.lesson();
    if (!lesson || lesson.attemptsRemaining <= 0 || this.submitting() || this.submitted()) return;
    if (!forceFromTimeout && !this.allQuestionsAnswered()) return;

    const answers = lesson.questions.map((_question, index) => this.selectedAnswers()[index] ?? -1);
    const durationSeconds = Math.max(1, Math.round((Date.now() - this.attemptStartedAt) / 1000));

    this.stopTimer();
    this.submitting.set(true);
    this.errorMessage.set('');

    this.lessonService.submitAttempt(this.lessonId, answers, durationSeconds).subscribe({
      next: ({ result }) => {
        this.result.set(result);
        this.submitted.set(true);
        this.submitting.set(false);
        this.lesson.update((current) => current ? {
          ...current,
          attemptsUsed: result.attemptsUsed,
          attemptsRemaining: result.attemptsRemaining,
          bestScore: result.disregarded ? current.bestScore : Math.max(current.bestScore ?? 0, result.score),
          bestPercentage: result.disregarded ? current.bestPercentage : Math.max(current.bestPercentage ?? 0, result.percentage)
        } : current);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'The lesson result could not be saved.');
        this.submitting.set(false);
      }
    });
  }

  // Fetch lesson details and initialize quiz state
  private loadLesson(): void {
    this.lessonService.getLesson(this.lessonId).subscribe({
      next: ({ lesson }) => {
        // Protect older rows created before lesson_type/content/time_limit_minutes were introduced
        // The backend also normalises these values
        const normalisedLesson: Lesson = {
          ...lesson,
          lessonType: lesson.lessonType || 'quiz',
          content: lesson.content || '',
          timeLimitMinutes: lesson.timeLimitMinutes ?? null
        };
        this.lesson.set(normalisedLesson);

        const requiresStart = normalisedLesson.lessonType === 'guided' || !!normalisedLesson.timeLimitMinutes;
        this.quizStarted.set(!requiresStart);
        if (!requiresStart) this.attemptStartedAt = Date.now();

        this.loading.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'The lesson could not be loaded.');
        this.loading.set(false);
      }
    });
  }

  // Track quiz deadline and submit attempt when time runs out
  private startTimer(timeLimitMinutes: number | null): void {
    this.stopTimer();
    if (!timeLimitMinutes || timeLimitMinutes <= 0) {
      this.remainingSeconds.set(null);
      return;
    }

    this.remainingSeconds.set(timeLimitMinutes * 60);
    this.timerHandle = setInterval(() => {
      const remaining = this.remainingSeconds();
      if (remaining === null) return;

      if (remaining <= 1) {
        this.remainingSeconds.set(0);
        this.timedOut.set(true);
        this.stopTimer();
        this.saveAttempt(true);
        return;
      }

      this.remainingSeconds.set(remaining - 1);
    }, 1000);
  }

  // Clear quiz countdown when leaving or submitting
  private stopTimer(): void {
    if (this.timerHandle !== null) {
      clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  }
}
