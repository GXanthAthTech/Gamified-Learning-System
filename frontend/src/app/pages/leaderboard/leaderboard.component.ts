import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { StudentRecord } from '../../models/teacher.model';
import { ProfileService } from '../../services/profile.service';
import { TeacherService } from '../../services/teacher.service';

@Component({ selector: 'app-leaderboard', standalone: true, imports: [CommonModule, RouterLink], templateUrl: './leaderboard.component.html', styleUrl: './leaderboard.component.css' })
export class LeaderboardComponent implements OnInit {
  private readonly teacherService = inject(TeacherService);
  readonly profileService = inject(ProfileService);
  readonly students = signal<StudentRecord[]>([]);
  readonly loading = signal(true);
  readonly exporting = signal(false);
  readonly message = signal('');
  readonly exportMessage = signal('');
  readonly metric = signal<'level' | 'streak' | 'points'>('level');

  ngOnInit(): void { this.load('level'); }

  // Fetch teacher leaderboard using selected ranking metric
  load(metric: 'level' | 'streak' | 'points'): void {
    this.metric.set(metric); this.loading.set(true); this.message.set(''); this.exportMessage.set('');
    this.teacherService.getLeaderboard(metric).subscribe({
      next: r => { this.students.set(r.students); this.loading.set(false); },
      error: e => { this.message.set(e.error?.message || 'Leaderboard could not be loaded.'); this.loading.set(false); }
    });
  }

  // Export current leaderboard as CSV
  exportCsv(): void {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportMessage.set('');
    const metric = this.metric();
    this.teacherService.exportLeaderboard(metric).subscribe({
      next: (blob) => {
        this.downloadBlob(blob, `private-leaderboard-${metric}.csv`);
        this.exporting.set(false);
      },
      error: () => {
        this.exportMessage.set('The leaderboard CSV could not be exported.');
        this.exporting.set(false);
      }
    });
  }

  value(student: StudentRecord): number { return this.metric() === 'level' ? student.level : this.metric() === 'points' ? student.totalXp : student.currentStreak; }
  label(): string { return this.metric() === 'level' ? 'Level' : this.metric() === 'points' ? 'XP' : 'Day streak'; }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}
