import { Component, input } from '@angular/core';

@Component({
  selector: 'app-lesson-name',
  standalone: true,
  template: `<span class="lesson-name">{{ name() }}</span>`,
  styles: [`
    .lesson-name {
      font-weight: 700;
      line-height: 1.3;
    }
  `]
})
export class LessonNameComponent {
  readonly name = input.required<string>();
}
