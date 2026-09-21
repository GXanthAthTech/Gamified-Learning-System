import { Routes } from '@angular/router';

import { authGuard } from './guards/auth.guard';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { HomeComponent } from './pages/home/home.component';
import { LessonComponent } from './pages/lesson/lesson.component';
import { MyLessonsComponent } from './pages/my-lessons/my-lessons.component';
import { ProfileComponent } from './pages/profile/profile.component';
import { PublicProfileComponent } from './pages/public-profile/public-profile.component';
import { DailyLeaderboardsComponent } from './pages/daily-leaderboards/daily-leaderboards.component';
import { QuestBoardComponent } from './pages/quest-board/quest-board.component';
import { LeaderboardComponent } from './pages/leaderboard/leaderboard.component';
import { StudentRegistryComponent } from './pages/student-registry/student-registry.component';
import { CompetitionsComponent } from './pages/competitions/competitions.component';
import { CompetitionQuizComponent } from './pages/competition-quiz/competition-quiz.component';
import { MessagesComponent } from './pages/messages/messages.component';
import { teacherGuard } from './guards/teacher.guard';

export const routes: Routes = [
  { path: '', component: HomeComponent },
  { path: 'dashboard', component: DashboardComponent, canActivate: [authGuard] },
  { path: 'my-lessons', component: MyLessonsComponent, canActivate: [authGuard] },
  { path: 'profile', component: ProfileComponent, canActivate: [authGuard] },
  { path: 'profiles/:friendCode', component: PublicProfileComponent, canActivate: [authGuard] },
  { path: 'friend-challenge', component: DailyLeaderboardsComponent, canActivate: [authGuard] },
  { path: 'quests', component: QuestBoardComponent, canActivate: [authGuard] },
  { path: 'competitions', component: CompetitionsComponent, canActivate: [authGuard] },
  { path: 'messages', component: MessagesComponent, canActivate: [authGuard] },
  { path: 'competitions/:id', component: CompetitionsComponent, canActivate: [authGuard] },
  { path: 'competitions/:id/quizzes/:quizId', component: CompetitionQuizComponent, canActivate: [authGuard] },
  { path: 'private-leaderboards', component: LeaderboardComponent, canActivate: [authGuard, teacherGuard] },
  { path: 'student-registry', component: StudentRegistryComponent, canActivate: [authGuard, teacherGuard] },
  { path: 'leaderboard', redirectTo: 'private-leaderboards', pathMatch: 'full' },
  { path: 'lessons/:id', component: LessonComponent, canActivate: [authGuard] },
  { path: '**', redirectTo: '' }
];
