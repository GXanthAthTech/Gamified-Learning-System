import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import {
  CompetitionCreatePayload,
  CompetitionDetail,
  CompetitionLeaderboardEntry,
  CompetitionLeaderboardVisibility,
  CompetitionSummary,
  CompetitionWinnerBadge,
  TeacherCompetitionQuiz
} from '../../models/competition.model';
import { AuthService } from '../../services/auth.service';
import { CompetitionService } from '../../services/competition.service';

@Component({
  selector: 'app-competitions',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatButtonModule, MatCardModule],
  templateUrl: './competitions.component.html',
  styleUrl: './competitions.component.css'
})
export class CompetitionsComponent {
  private readonly competitionService = inject(CompetitionService);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly competitions = signal<CompetitionSummary[]>([]);
  readonly detail = signal<CompetitionDetail | null>(null);
  readonly leaderboard = signal<CompetitionLeaderboardEntry[]>([]);
  readonly teacherQuizzes = signal<TeacherCompetitionQuiz[]>([]);
  readonly winnerBadges = signal<CompetitionWinnerBadge[]>([]);
  readonly selectedQuizIds = signal<Set<number>>(new Set());
  readonly loading = signal(true);
  readonly actionBusy = signal(false);
  readonly createOpen = signal(false);
  readonly leaderboardLoading = signal(false);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly leaderboardMessage = signal('');
  readonly currentLevel = signal(0);

  readonly isTeacher = computed(() => this.authService.isTeacher());
  readonly liveCompetitions = computed(() => this.competitions().filter((item) => item.status === 'live'));
  readonly scheduledCompetitions = computed(() => this.competitions().filter((item) => item.status === 'scheduled'));
  readonly endedCompetitions = computed(() => this.competitions().filter((item) => item.status === 'ended'));

  form = {
    title: '',
    description: '',
    availableFrom: this.toLocalInput(new Date(Date.now() + 60 * 60_000)),
    availableUntil: this.toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60_000)),
    registrationDeadline: '',
    requiredLevel: null as number | null,
    maxParticipants: null as number | null,
    participantTimeLimitMinutes: null as number | null,
    leaderboardVisibility: 'live' as CompetitionLeaderboardVisibility,
    requireSequence: true,
    winnerAchievementId: null as number | null
  };

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const id = Number(params.get('id'));
      this.clearMessages();
      if (Number.isInteger(id) && id > 0) {
        this.loadDetail(id);
      } else {
        this.detail.set(null);
        this.loadList();
      }
    });
  }

  toggleCreate(): void {
    const next = !this.createOpen();
    this.createOpen.set(next);
    if (next) {
      if (this.teacherQuizzes().length === 0) this.loadTeacherQuizzes();
      if (this.winnerBadges().length === 0) this.loadWinnerBadges();
    }
  }

  toggleQuiz(id: number): void {
    this.selectedQuizIds.update((current) => {
      const next = new Set(current);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  selectAllQuizzes(): void {
    this.selectedQuizIds.set(new Set(this.teacherQuizzes().map((quiz) => quiz.id)));
  }

  clearQuizSelection(): void {
    this.selectedQuizIds.set(new Set());
  }

  // Validate competition details and selected quizzes before creation
  createCompetition(): void {
    if (this.actionBusy()) return;
    this.clearMessages();

    if (!this.form.title.trim()) {
      this.errorMessage.set('Enter a competition title.');
      return;
    }
    if (!this.form.availableFrom || !this.form.availableUntil) {
      this.errorMessage.set('Choose the competition start and end time.');
      return;
    }
    if (this.selectedQuizIds().size === 0) {
      this.errorMessage.set('Select at least one quiz.');
      return;
    }

    const payload: CompetitionCreatePayload = {
      title: this.form.title.trim(),
      description: this.form.description.trim(),
      availableFrom: new Date(this.form.availableFrom).toISOString(),
      availableUntil: new Date(this.form.availableUntil).toISOString(),
      registrationDeadline: this.form.registrationDeadline ? new Date(this.form.registrationDeadline).toISOString() : null,
      requiredLevel: this.numberOrNull(this.form.requiredLevel),
      maxParticipants: this.numberOrNull(this.form.maxParticipants),
      participantTimeLimitMinutes: this.numberOrNull(this.form.participantTimeLimitMinutes),
      leaderboardVisibility: this.form.leaderboardVisibility,
      requireSequence: this.form.requireSequence,
      winnerAchievementId: this.numberOrNull(this.form.winnerAchievementId),
      lessonIds: this.teacherQuizzes().filter((quiz) => this.selectedQuizIds().has(quiz.id)).map((quiz) => quiz.id)
    };

    this.actionBusy.set(true);
    this.competitionService.createCompetition(payload).subscribe({
      next: ({ message, competitionId }) => {
        this.actionBusy.set(false);
        this.successMessage.set(message);
        this.router.navigate(['/competitions', competitionId]);
      },
      error: (error) => {
        this.actionBusy.set(false);
        this.errorMessage.set(error.error?.message || 'Competition could not be created.');
      }
    });
  }

  // Register current student for selected competition
  joinCompetition(): void {
    const competition = this.detail();
    if (!competition || this.actionBusy()) return;
    this.actionBusy.set(true);
    this.clearMessages();
    this.competitionService.joinCompetition(competition.id).subscribe({
      next: ({ message }) => {
        this.successMessage.set(message);
        this.actionBusy.set(false);
        this.loadDetail(competition.id, false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Competition registration failed.');
        this.actionBusy.set(false);
      }
    });
  }

  // Start competition and load its active quiz
  startCompetition(): void {
    const competition = this.detail();
    if (!competition || this.actionBusy()) return;
    this.actionBusy.set(true);
    this.clearMessages();
    this.competitionService.startCompetition(competition.id).subscribe({
      next: ({ message }) => {
        this.successMessage.set(message);
        this.actionBusy.set(false);
        this.loadDetail(competition.id, false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Competition could not be started.');
        this.actionBusy.set(false);
      }
    });
  }

  // Explain why competition registration is unavailable
  joinDisabledReason(competition: CompetitionDetail): string {
    if (competition.registered) return 'Registered';
    if (!competition.levelEligible) return `Requires level ${competition.requiredLevel}`;
    if (!competition.registrationOpen) return 'Registration closed';
    if (!competition.capacityAvailable) return 'Competition full';
    return '';
  }

  formatDate(value: string | null): string {
    return value ? new Date(value).toLocaleString() : 'No separate deadline';
  }

  formatDuration(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return minutes > 0 ? `${minutes}m ${remainder}s` : `${remainder}s`;
  }

  selectedWinnerBadge(): CompetitionWinnerBadge | null {
    const selectedId = this.numberOrNull(this.form.winnerAchievementId);
    if (selectedId === null) return null;
    return this.winnerBadges().find((badge) => badge.id === selectedId) || null;
  }

  // Load competitions and separate entries by status
  private loadList(): void {
    this.loading.set(true);
    this.competitionService.listCompetitions().subscribe({
      next: ({ competitions, currentLevel }) => {
        this.competitions.set(competitions);
        this.currentLevel.set(currentLevel);
        this.loading.set(false);
        if (this.isTeacher()) {
          this.loadTeacherQuizzes();
          this.loadWinnerBadges();
        }
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Competitions could not be loaded.');
        this.loading.set(false);
      }
    });
  }

  // Fetch full details for selected competition
  private loadDetail(id: number, showLoading = true): void {
    if (showLoading) this.loading.set(true);
    this.competitionService.getCompetition(id).subscribe({
      next: ({ competition, currentLevel }) => {
        this.detail.set(competition);
        this.currentLevel.set(currentLevel);
        this.loading.set(false);
        this.loadLeaderboard(id);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Competition could not be loaded.');
        this.loading.set(false);
      }
    });
  }

  private loadTeacherQuizzes(): void {
    if (!this.isTeacher()) return;
    this.competitionService.getTeacherQuizzes().subscribe({
      next: ({ quizzes }) => this.teacherQuizzes.set(quizzes),
      error: (error) => this.errorMessage.set(error.error?.message || 'Teacher quizzes could not be loaded.')
    });
  }

  private loadWinnerBadges(): void {
    if (!this.isTeacher()) return;
    this.competitionService.getWinnerBadges().subscribe({
      next: ({ badges }) => this.winnerBadges.set(badges),
      error: (error) => this.errorMessage.set(error.error?.message || 'Winner badges could not be loaded.')
    });
  }

  // Load rankings for selected competition
  private loadLeaderboard(id: number): void {
    this.leaderboardLoading.set(true);
    this.leaderboardMessage.set('');
    this.competitionService.getLeaderboard(id).subscribe({
      next: ({ leaderboard }) => {
        this.leaderboard.set(leaderboard);
        this.leaderboardLoading.set(false);
      },
      error: (error) => {
        this.leaderboard.set([]);
        this.leaderboardMessage.set(error.error?.message || 'Leaderboard is not available yet.');
        this.leaderboardLoading.set(false);
      }
    });
  }

  private numberOrNull(value: number | null): number | null {
    if (value === null || value === undefined || value === ('' as any)) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private clearMessages(): void {
    this.errorMessage.set('');
    this.successMessage.set('');
  }

  // Convert date into value compatible with datetime-local input
  private toLocalInput(date: Date): string {
    const offset = date.getTimezoneOffset() * 60_000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 16);
  }
}
