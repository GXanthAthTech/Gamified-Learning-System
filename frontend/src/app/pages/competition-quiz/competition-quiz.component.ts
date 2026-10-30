import { CommonModule } from '@angular/common';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { CompetitionQuiz, CompetitionQuizResult } from '../../models/competition.model';
import { CompetitionService } from '../../services/competition.service';

@Component({
  selector: 'app-competition-quiz',
  standalone: true,
  imports: [CommonModule, RouterLink, MatButtonModule],
  templateUrl: './competition-quiz.component.html',
  styleUrl: './competition-quiz.component.css'
})
export class CompetitionQuizComponent implements OnDestroy {
  private readonly competitionService = inject(CompetitionService);
  private readonly route = inject(ActivatedRoute);

  readonly quiz = signal<CompetitionQuiz | null>(null);
  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly errorMessage = signal('');
  readonly result = signal<CompetitionQuizResult | null>(null);
  readonly answers = signal<Array<number | null>>([]);
  readonly currentQuestionIndex = signal(0);
  readonly remainingSeconds = signal<number | null>(null);
  readonly timedOut = signal(false);

  readonly currentQuestion = computed(() => this.quiz()?.questions[this.currentQuestionIndex()] || null);
  readonly allAnswered = computed(() => this.answers().length > 0 && this.answers().every((answer) => answer !== null));
  readonly timerText = computed(() => {
    const value = this.remainingSeconds();
    if (value == null) return '';
    const minutes = Math.floor(value / 60).toString().padStart(2, '0');
    const seconds = (value % 60).toString().padStart(2, '0');
    return `${minutes}:${seconds}`;
  });

  competitionId = 0;
  private quizId = 0;
  private timerHandle: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.competitionId = Number(this.route.snapshot.paramMap.get('id'));
    this.quizId = Number(this.route.snapshot.paramMap.get('quizId'));
    if (!Number.isInteger(this.competitionId) || !Number.isInteger(this.quizId)) {
      this.errorMessage.set('Invalid competition quiz.');
      this.loading.set(false);
      return;
    }
    this.loadQuiz();
  }

  selectAnswer(optionIndex: number): void {
    if (this.submitting() || this.result()) return;
    this.answers.update((answers) => {
      const next = [...answers];
      next[this.currentQuestionIndex()] = optionIndex;
      return next;
    });
  }

  previous(): void {
    this.currentQuestionIndex.update((index) => Math.max(0, index - 1));
  }

  next(): void {
    const max = Math.max(0, (this.quiz()?.questions.length || 1) - 1);
    this.currentQuestionIndex.update((index) => Math.min(max, index + 1));
  }

  // Submit selected answers, also allowing automatic submission on timeout
  submit(fromTimeout = false): void {
    const quiz = this.quiz();
    if (!quiz || this.submitting() || this.result()) return;
    if (!fromTimeout && !this.allAnswered()) {
      this.errorMessage.set('Answer every question before submitting.');
      return;
    }

    this.submitting.set(true);
    this.errorMessage.set('');
    const elapsed = Math.max(1, Math.floor((Date.now() - new Date(quiz.quizStartedAt).getTime()) / 1000));
    this.competitionService.submitQuiz(this.competitionId, this.quizId, this.answers(), elapsed).subscribe({
      next: ({ result }) => {
        this.stopTimer();
        this.result.set(result);
        this.submitting.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Competition quiz could not be submitted.');
        this.submitting.set(false);
      }
    });
  }

  ngOnDestroy(): void {
    this.stopTimer();
  }

  // Load competition quiz and restore remaining time from server deadline
  private loadQuiz(): void {
    this.loading.set(true);
    this.competitionService.getQuiz(this.competitionId, this.quizId).subscribe({
      next: ({ quiz }) => {
        this.quiz.set(quiz);
        this.answers.set(Array.from({ length: quiz.questions.length }, () => null));
        this.loading.set(false);
        this.startTimer(quiz.quizDeadline);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Competition quiz could not be loaded.');
        this.loading.set(false);
      }
    });
  }

  // Update remaining time and submit automatically once deadline passes
  private startTimer(deadlineIso: string): void {
    this.stopTimer();
    const deadline = new Date(deadlineIso).getTime();
    const update = () => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      this.remainingSeconds.set(seconds);
      if (seconds <= 0 && !this.result() && !this.submitting()) {
        this.timedOut.set(true);
        this.stopTimer();
        this.submit(true);
      }
    };
    update();
    this.timerHandle = setInterval(update, 500);
  }

  // Clear active countdown interval
  private stopTimer(): void {
    if (this.timerHandle) clearInterval(this.timerHandle);
    this.timerHandle = null;
  }
}
