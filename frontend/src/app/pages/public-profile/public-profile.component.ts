import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AssignableLesson } from '../../models/teacher.model';
import { PublicProfile } from '../../models/profile.model';
import { ProfileService } from '../../services/profile.service';
import { TeacherService } from '../../services/teacher.service';

@Component({
  selector: 'app-public-profile', standalone: true, imports: [CommonModule, RouterLink],
  templateUrl: './public-profile.component.html', styleUrl: './public-profile.component.css'
})
export class PublicProfileComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly teacherService = inject(TeacherService);
  readonly profileService = inject(ProfileService);
  readonly profile = signal<PublicProfile | null>(null);
  readonly lessons = signal<AssignableLesson[]>([]);
  readonly isLoading = signal(true);
  readonly lessonsLoading = signal(false);
  readonly message = signal('');
  readonly lessonMessage = signal('');
  readonly viewerIsTeacher = signal(false);
  readonly activeTab = signal<'profile' | 'lessons'>('profile');
  private friendCode = '';

  ngOnInit(): void {
    this.friendCode = this.route.snapshot.paramMap.get('friendCode') || '';
    this.profileService.getPublicProfile(this.friendCode).subscribe({
      next: ({ profile, viewerAccountType }) => {
        this.profile.set(profile); this.viewerIsTeacher.set(viewerAccountType === 'teacher'); this.isLoading.set(false);
      },
      error: error => { this.message.set(error.error?.message || 'Profile could not be loaded.'); this.isLoading.set(false); }
    });
  }

  showLessons(): void { this.activeTab.set('lessons'); if (!this.lessons().length) this.loadLessons(); }
  loadLessons(): void {
    this.lessonsLoading.set(true); this.lessonMessage.set('');
    this.teacherService.getStudentLessons(this.friendCode).subscribe({
      next: r => { this.lessons.set(r.lessons); this.lessonsLoading.set(false); },
      error: e => { this.lessonMessage.set(e.error?.message || 'Lessons could not be loaded.'); this.lessonsLoading.set(false); }
    });
  }
  toggleLesson(lesson: AssignableLesson): void {
    const request = lesson.assigned ? this.teacherService.removeLesson(this.friendCode, lesson.id) : this.teacherService.assignLesson(this.friendCode, lesson.id);
    request.subscribe({ next: r => { lesson.assigned = !lesson.assigned; this.lessons.set([...this.lessons()]); this.lessonMessage.set(r.message); }, error: e => this.lessonMessage.set(e.error?.message || 'Lesson assignment could not be updated.') });
  }
}
