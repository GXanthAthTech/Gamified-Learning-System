import { Routes } from '@angular/router';

import { authGuard } from './guards/auth.guard';
import { teacherGuard } from './guards/teacher.guard';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { HomeComponent } from './pages/home/home.component';
import { LessonComponent } from './pages/lesson/lesson.component';
import { LeaderboardComponent } from './pages/leaderboard/leaderboard.component';
import { MyLessonsComponent } from './pages/my-lessons/my-lessons.component';
import { ProfileComponent } from './pages/profile/profile.component';
import { PublicProfileComponent } from './pages/public-profile/public-profile.component';
import { StudentRegistryComponent } from './pages/student-registry/student-registry.component';

export const routes: Routes = [
  { path: '', component: HomeComponent },
  { path: 'dashboard', component: DashboardComponent, canActivate: [authGuard] },
  { path: 'my-lessons', component: MyLessonsComponent, canActivate: [authGuard] },
  { path: 'profile', component: ProfileComponent, canActivate: [authGuard] },
  { path: 'profiles/:friendCode', component: PublicProfileComponent, canActivate: [authGuard] },
  { path: 'lessons/:id', component: LessonComponent, canActivate: [authGuard] },
  { path: 'leaderboard', component: LeaderboardComponent, canActivate: [authGuard, teacherGuard] },
  { path: 'student-registry', component: StudentRegistryComponent, canActivate: [authGuard, teacherGuard] },
  { path: '**', redirectTo: '' }
];
