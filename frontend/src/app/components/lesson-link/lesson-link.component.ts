import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LessonNameComponent } from '../lesson-name/lesson-name.component';

@Component({
  selector: 'app-lesson-link',
  standalone: true,
  imports: [RouterLink, LessonNameComponent],
  template: `
    <a class="lesson-link" [routerLink]="['/lessons', lessonId()]">
      <app-lesson-name [name]="name()" />
    </a>
  `,
  styles: [`
    .lesson-link {
      display: inline-block;
      color: #2453cc;
      text-decoration: none;
    }
    .lesson-link:hover,
    .lesson-link:focus-visible {
      text-decoration: underline;
    }
  `]
})
export class LessonLinkComponent {
  readonly lessonId = input.required<number>();
  readonly name = input.required<string>();
}
