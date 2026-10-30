import { CommonModule } from '@angular/common';
import { Component, Inject, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { finalize, timeout } from 'rxjs';

import { AuthService } from '../../services/auth.service';

export interface AuthDialogData {
  mode: 'login' | 'register';
}

@Component({
  selector: 'app-auth-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatCheckboxModule,
    MatSnackBarModule
  ],
  templateUrl: './auth-dialog.component.html',
  styleUrl: './auth-dialog.component.css'
})
export class AuthDialogComponent {
  mode: 'login' | 'register';
  form = {
    displayName: '',
    email: '',
    password: '',
    acceptedEula: false
  };
  isSubmitting = false;
  errorMessage = '';
  showPassword = false;

  private readonly dialogRef = inject(MatDialogRef<AuthDialogComponent>);
  private readonly snackBar = inject(MatSnackBar);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  constructor(@Inject(MAT_DIALOG_DATA) public data: AuthDialogData) {
    this.mode = data.mode;
  }

  togglePasswordVisibility(): void {
    this.showPassword = !this.showPassword;
  }

  // Choose registration or login based on active dialog mode
  submit(): void {
    this.errorMessage = '';

    if (this.mode === 'register') {
      this.register();
      return;
    }

    this.login();
  }

  // Validate registration fields and EULA before requesting account creation
  private register(): void {
    const displayName = this.form.displayName.trim();
    const email = this.form.email.trim().toLowerCase();

    if (!displayName || !email || !this.form.password) {
      this.errorMessage = 'Please complete every required field.';
      return;
    }

    if (this.form.password.length < 8) {
      this.errorMessage = 'Password must be at least 8 characters long.';
      return;
    }

    if (!this.form.acceptedEula) {
      this.errorMessage = 'You must accept the End User Licence Agreement.';
      return;
    }

    this.isSubmitting = true;
    this.authService
      .register({
        displayName,
        email,
        password: this.form.password,
        acceptedEula: this.form.acceptedEula
      })
      .pipe(
        timeout(10000),
        finalize(() => {
          this.isSubmitting = false;
        })
      )
      .subscribe({
        next: () => {
          this.snackBar.open('Account created successfully. You can now log in.', 'Close', {
            duration: 2500
          });
          this.dialogRef.close(true);
        },
        error: (error) => {
          this.errorMessage = this.getErrorMessage(
            error,
            'We could not create your account right now. Check that the backend is running.'
          );
        }
      });
  }

  // Validate credentials and submit login request
  private login(): void {
    const email = this.form.email.trim().toLowerCase();

    if (!email || !this.form.password) {
      this.errorMessage = 'Please enter your email and password.';
      return;
    }

    this.isSubmitting = true;
    this.authService
      .login({
        email,
        password: this.form.password
      })
      .pipe(
        timeout(10000),
        finalize(() => {
          this.isSubmitting = false;
        })
      )
      .subscribe({
        next: () => {
          this.snackBar.open('Welcome back!', 'Close', { duration: 2500 });
          this.dialogRef.close(true);
          this.router.navigate(['/dashboard']);
        },
        error: (error) => {
          this.errorMessage = this.getErrorMessage(
            error,
            'Login failed. Check your details and confirm the backend is running.'
          );
        }
      });
  }

  // Extract server error message and handle request timeouts
  private getErrorMessage(error: any, fallback: string): string {
    if (error?.name === 'TimeoutError') {
      return 'The backend did not respond. Check that the backend is running on port 3000.';
    }

    return error?.error?.message || error?.message || fallback;
  }
}
