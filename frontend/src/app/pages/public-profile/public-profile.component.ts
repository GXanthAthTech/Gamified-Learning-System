import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LessonUpload } from '../../models/lesson.model';
import { FriendshipStatus, PublicProfile } from '../../models/profile.model';
import { AssignableLesson, StudentAnalyticsData, StudentAnalyticsRange } from '../../models/teacher.model';
import { AuthService } from '../../services/auth.service';
import { LessonService } from '../../services/lesson.service';
import { ProfileService } from '../../services/profile.service';
import { TeacherService } from '../../services/teacher.service';

@Component({
  selector: 'app-public-profile',
  standalone: true,
  imports: [CommonModule, RouterLink, MatButtonModule],
  templateUrl: './public-profile.component.html',
  styleUrl: './public-profile.component.css'
})
export class PublicProfileComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  readonly profileService = inject(ProfileService);
  readonly authService = inject(AuthService);
  private readonly teacherService = inject(TeacherService);
  private readonly lessonService = inject(LessonService);
  private readonly cdr = inject(ChangeDetectorRef);

  profile: PublicProfile | null = null;
  friendshipStatus: FriendshipStatus = 'none';
  isLoading = true;
  isUpdatingFriend = false;
  message = '';
  friendMessage = '';

  teacherTab: 'profile' | 'analytics' | 'lessons' = 'profile';
  analyticsRange: StudentAnalyticsRange = 'week';
  analytics: StudentAnalyticsData | null = null;
  analyticsLoading = false;
  analyticsMessage = '';
  exporting = false;
  assignableLessons: AssignableLesson[] = [];
  assignmentsLoading = false;
  assignmentMessage = '';
  updatingLessonId: number | null = null;
  batchUploading = false;
  batchUploadProgress = '';
  batchUploadDetails: string[] = [];

  ngOnInit(): void {
    console.info('[PublicProfile] component initialised', { url: window.location.href });
    this.load();
  }

  get canViewAnalytics(): boolean {
    return Boolean(this.authService.isTeacher() && this.profile?.accountType === 'student');
  }

  sendFriendRequest(): void {
    if (!this.profile || this.isUpdatingFriend) return;
    this.isUpdatingFriend = true;
    this.friendMessage = '';
    this.profileService.sendFriendRequest(this.profile.friendCode).subscribe({
      next: ({ message, friendshipStatus }) => {
        this.friendMessage = message;
        this.friendshipStatus = friendshipStatus || 'outgoing';
        this.isUpdatingFriend = false;
        this.cdr.markForCheck();
      },
      error: (error) => {
        console.error('[PublicProfile] friend request subscription error', error);
        const debugSuffix = error?.error?.debugId ? ` (debug: ${error.error.debugId})` : '';
        const statusSuffix = error?.status ? ` [HTTP ${error.status}]` : '';
        this.friendMessage = `${error?.error?.message || 'Friend request could not be sent.'}${statusSuffix}${debugSuffix}`;
        this.isUpdatingFriend = false;
        this.cdr.markForCheck();
      }
    });
  }

  setTeacherTab(tab: 'profile' | 'analytics' | 'lessons'): void {
    this.teacherTab = tab;
    if (tab === 'analytics' && this.canViewAnalytics && !this.analytics) {
      this.loadAnalytics();
    }
    if (tab === 'lessons' && this.canViewAnalytics && this.assignableLessons.length === 0) {
      this.loadAssignableLessons();
    }
  }

  loadAssignableLessons(): void {
    if (!this.profile || !this.canViewAnalytics || this.assignmentsLoading) return;
    this.assignmentsLoading = true;
    this.assignmentMessage = '';

    this.teacherService.getStudentLessons(this.profile.friendCode).subscribe({
      next: ({ lessons }) => {
        this.assignableLessons = lessons;
        this.assignmentsLoading = false;
        this.cdr.markForCheck();
      },
      error: (error) => {
        console.error('[StudentLessons] load failed', error);
        this.assignmentMessage = error?.error?.message || 'Assignable lessons could not be loaded.';
        this.assignmentsLoading = false;
        this.cdr.markForCheck();
      }
    });
  }

  // Upload multiple lesson files and track individual results
  async handleBatchLessonFiles(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    if (!this.profile || !this.canViewAnalytics || this.batchUploading || files.length === 0) return;

    const invalidFiles = files.filter((file) => !file.name.toLowerCase().endsWith('.json'));
    if (invalidFiles.length > 0) {
      this.assignmentMessage = `Only JSON lesson files are supported. Remove: ${invalidFiles.map((file) => file.name).join(', ')}`;
      input.value = '';
      this.cdr.markForCheck();
      return;
    }

    this.batchUploading = true;
    this.batchUploadDetails = [];
    this.assignmentMessage = '';
    let assignedCount = 0;

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      this.batchUploadProgress = `Uploading ${index + 1} of ${files.length}: ${file.name}`;
      this.cdr.markForCheck();

      try {
        const raw = await file.text();
        const lesson = JSON.parse(raw) as LessonUpload;
        const uploadResponse = await firstValueFrom(this.lessonService.uploadLesson(lesson));
        await firstValueFrom(this.teacherService.assignLesson(this.profile.friendCode, uploadResponse.lesson.id));
        assignedCount += 1;
      } catch (error: any) {
        const validationErrors = Array.isArray(error?.error?.errors) ? ` ${error.error.errors.join(' ')}` : '';
        const reason = error?.error?.message || (error instanceof SyntaxError ? 'Invalid JSON.' : 'Upload or assignment failed.');
        this.batchUploadDetails.push(`${file.name}: ${reason}${validationErrors}`);
      }
    }

    this.batchUploading = false;
    this.batchUploadProgress = '';
    input.value = '';

    if (this.batchUploadDetails.length === 0) {
      this.assignmentMessage = `${assignedCount} lesson${assignedCount === 1 ? '' : 's'} uploaded and assigned successfully.`;
    } else {
      this.assignmentMessage = `${assignedCount} of ${files.length} lessons uploaded and assigned. ${this.batchUploadDetails.length} failed.`;
    }

    this.loadAssignableLessons();
    this.cdr.markForCheck();
  }

  // Assign or remove selected lesson for current student
  toggleLessonAssignment(lesson: AssignableLesson): void {
    if (!this.profile || this.updatingLessonId !== null) return;
    this.updatingLessonId = lesson.id;
    this.assignmentMessage = '';

    const request = lesson.assigned
      ? this.teacherService.removeLesson(this.profile.friendCode, lesson.id)
      : this.teacherService.assignLesson(this.profile.friendCode, lesson.id);

    request.subscribe({
      next: ({ message }) => {
        lesson.assigned = !lesson.assigned;
        this.assignmentMessage = message;
        this.updatingLessonId = null;
        this.cdr.markForCheck();
      },
      error: (error) => {
        console.error('[StudentLessons] assignment update failed', error);
        this.assignmentMessage = error?.error?.message || 'Lesson assignment could not be updated.';
        this.updatingLessonId = null;
        this.cdr.markForCheck();
      }
    });
  }

  // Update analytics period and reload student statistics
  setAnalyticsRange(range: StudentAnalyticsRange): void {
    if (this.analyticsRange === range && this.analytics) return;
    this.analyticsRange = range;
    this.loadAnalytics();
  }

  // Load teacher-only student performance statistics
  loadAnalytics(): void {
    if (!this.profile || !this.canViewAnalytics || this.analyticsLoading) return;
    this.analyticsLoading = true;
    this.analyticsMessage = '';

    this.teacherService.getStudentAnalytics(this.profile.friendCode, this.analyticsRange).subscribe({
      next: ({ analytics }) => {
        this.analytics = analytics;
        this.analyticsLoading = false;
        this.cdr.markForCheck();
      },
      error: (error) => {
        console.error('[StudentAnalytics] load failed', error);
        this.analyticsMessage = error?.error?.message || 'Student analytics could not be loaded.';
        this.analyticsLoading = false;
        this.cdr.markForCheck();
      }
    });
  }

  // Export all available student records as CSV
  exportStudentCsv(): void {
    if (!this.profile || !this.canViewAnalytics || this.exporting) return;
    this.exporting = true;
    this.analyticsMessage = '';

    this.teacherService.exportStudentData(this.profile.friendCode).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `student-${this.profile!.friendCode}-learning-data.csv`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        this.exporting = false;
        this.cdr.markForCheck();
      },
      error: (error) => {
        console.error('[StudentAnalytics] CSV export failed', error);
        this.analyticsMessage = 'Student data could not be exported.';
        this.exporting = false;
        this.cdr.markForCheck();
      }
    });
  }

  // Find largest metric value for consistent chart scaling
  metricMax(metric: 'xpEarned' | 'quizAttempts' | 'lessonsCompleted' | 'lessonsEnrolled' | 'competitionEntries' | 'competitionQuizzes' | 'studyMinutes'): number {
    const values = this.analytics?.buckets.map((bucket) => Number(bucket[metric] || 0)) || [];
    return Math.max(1, ...values);
  }

  // Convert metric value into relative chart bar height
  barHeight(value: number | null, max: number): number {
    if (value === null || value <= 0) return 0;
    return Math.max(4, Math.min(100, (value / Math.max(max, 1)) * 100));
  }

  scoreHeight(value: number | null): number {
    if (value === null || value <= 0) return 0;
    return Math.max(4, Math.min(100, value));
  }

  // Find peak gamification value for chart scale
  gamificationMax(metric: 'gamificationQuests' | 'gamificationPowerups' | 'gamificationCompetitions' | 'gamificationAchievements' | 'gamificationSocial' | 'gamificationDifficulty' | 'gamificationStreak'): number {
    const values = this.analytics?.buckets.map((bucket) => Number(bucket[metric] || 0)) || [];
    return Math.max(1, ...values);
  }

  engagementOpacity(value: number, metric: 'gamificationQuests' | 'gamificationPowerups' | 'gamificationCompetitions' | 'gamificationAchievements' | 'gamificationSocial' | 'gamificationDifficulty' | 'gamificationStreak'): number {
    if (!value) return 0.1;
    return Math.max(0.35, Math.min(1, value / this.gamificationMax(metric)));
  }

  showBucketLabel(index: number, total: number): boolean {
    if (total <= 10) return true;
    return index === 0 || index === total - 1 || index % 5 === 0;
  }

  formatMinutes(minutes: number): string {
    if (minutes < 60) return `${Math.round(minutes)}m`;
    const hours = Math.floor(minutes / 60);
    const remainder = Math.round(minutes % 60);
    return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
  }

  // Load student profile using friend code from URL
  private load(): void {
    const friendCode = (this.route.snapshot.paramMap.get('friendCode') || '').trim();
    console.info('[PublicProfile] route friendCode:', friendCode);
    if (!/^1\d{7}$/.test(friendCode)) {
      console.error('[PublicProfile] invalid friend code in route:', friendCode);
      this.message = 'Invalid friend code in the profile URL.';
      this.isLoading = false;
      this.cdr.markForCheck();
      return;
    }

    this.profileService.getPublicProfile(friendCode).subscribe({
      next: ({ profile, friendshipStatus }) => {
        console.info('[PublicProfile] rendering profile', { profile, friendshipStatus });
        this.profile = profile;
        this.friendshipStatus = friendshipStatus;
        this.isLoading = false;
        this.cdr.markForCheck();
      },
      error: (error) => {
        console.error('[PublicProfile] load subscription error', error);
        this.message = error?.name === 'TimeoutError'
          ? 'Profile lookup timed out. Check the browser console and Railway backend logs for [ProfileSearch].'
          : error.error?.message || `Profile could not be loaded${error?.status ? ` (HTTP ${error.status})` : ''}.`;
        this.isLoading = false;
        this.cdr.markForCheck();
      }
    });
  }
}
