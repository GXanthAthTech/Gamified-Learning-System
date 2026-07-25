import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';

import { AuthDialogComponent } from '../../components/auth-dialog/auth-dialog.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [MatButtonModule, MatCardModule, MatDialogModule],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css'
})
export class HomeComponent {
  private readonly dialog = inject(MatDialog);

  openRegisterDialog(): void {
    this.dialog.open(AuthDialogComponent, {
      data: { mode: 'register' },
      width: '480px',
      maxWidth: 'calc(100vw - 32px)',
      panelClass: 'auth-dialog-panel'
    });
  }
}
