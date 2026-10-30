import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';

import { BroadcastNotification, DirectMessage, MessageContact, SentBroadcast } from '../../models/message.model';
import { AuthService } from '../../services/auth.service';
import { MessageService } from '../../services/message.service';

type MessageTab = 'direct' | 'secondary';

@Component({
  selector: 'app-messages',
  standalone: true,
  imports: [CommonModule, FormsModule, MatButtonModule, MatCardModule],
  templateUrl: './messages.component.html',
  styleUrl: './messages.component.css'
})
export class MessagesComponent {
  private readonly messageService = inject(MessageService);
  private readonly authService = inject(AuthService);

  readonly isTeacher = computed(() => this.authService.isTeacher());
  readonly activeTab = signal<MessageTab>('direct');
  readonly contacts = signal<MessageContact[]>([]);
  readonly selectedContact = signal<MessageContact | null>(null);
  readonly messages = signal<DirectMessage[]>([]);
  readonly notifications = signal<BroadcastNotification[]>([]);
  readonly broadcasts = signal<SentBroadcast[]>([]);
  readonly contactSearch = signal('');
  readonly messageDraft = signal('');
  readonly broadcastTitle = signal('');
  readonly broadcastBody = signal('');
  readonly loadingContacts = signal(true);
  readonly loadingConversation = signal(false);
  readonly loadingSecondary = signal(false);
  readonly sending = signal(false);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');

  readonly filteredContacts = computed(() => {
    const query = this.contactSearch().trim().toLowerCase();
    if (!query) return this.contacts();
    return this.contacts().filter((contact) => contact.displayName.toLowerCase().includes(query));
  });

  readonly unreadNotifications = computed(() => this.notifications().filter((item) => item.unread).length);

  constructor() {
    this.loadContacts();
  }

  setTab(tab: MessageTab): void {
    this.activeTab.set(tab);
    this.clearMessages();
    if (tab === 'secondary') {
      this.isTeacher() ? this.loadBroadcasts() : this.loadNotifications();
    }
  }

  selectContact(contact: MessageContact): void {
    if (this.selectedContact()?.id === contact.id && this.messages().length) return;
    this.selectedContact.set(contact);
    this.loadConversation(contact.id);
  }

  sendDirectMessage(): void {
    const contact = this.selectedContact();
    const body = this.messageDraft().trim();
    if (!contact || !body || this.sending()) return;

    this.sending.set(true);
    this.errorMessage.set('');
    this.messageService.sendMessage(contact.id, body).subscribe({
      next: ({ directMessage }) => {
        this.messages.update((items) => [...items, directMessage]);
        this.messageDraft.set('');
        this.sending.set(false);
        this.updateContactPreview(contact.id, directMessage.body, directMessage.createdAt, true);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Message could not be sent.');
        this.sending.set(false);
      }
    });
  }

  markNotificationRead(notification: BroadcastNotification): void {
    if (!notification.unread) return;
    this.messageService.markNotificationRead(notification.id).subscribe({
      next: ({ readAt }) => {
        this.notifications.update((items) => items.map((item) => item.id === notification.id
          ? { ...item, unread: false, readAt }
          : item));
        this.messageService.refreshUnreadCount();
      },
      error: (error) => this.errorMessage.set(error.error?.message || 'Notification could not be updated.')
    });
  }

  markAllNotificationsRead(): void {
    if (!this.unreadNotifications()) return;
    this.messageService.markAllNotificationsRead().subscribe({
      next: () => {
        const now = new Date().toISOString();
        this.notifications.update((items) => items.map((item) => ({ ...item, unread: false, readAt: item.readAt || now })));
        this.messageService.refreshUnreadCount();
      },
      error: (error) => this.errorMessage.set(error.error?.message || 'Notifications could not be updated.')
    });
  }

  // Send notification to all students from teacher account
  sendBroadcast(): void {
    const title = this.broadcastTitle().trim();
    const body = this.broadcastBody().trim();
    if (!title || !body || this.sending()) {
      if (!title || !body) this.errorMessage.set('Enter both a notification title and message.');
      return;
    }

    this.sending.set(true);
    this.clearMessages();
    this.messageService.sendBroadcast(title, body).subscribe({
      next: ({ message }) => {
        this.successMessage.set(message);
        this.broadcastTitle.set('');
        this.broadcastBody.set('');
        this.sending.set(false);
        this.loadBroadcasts(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Notification could not be sent.');
        this.sending.set(false);
      }
    });
  }

  formatDate(value: string | null): string {
    return value ? new Date(value).toLocaleString() : '';
  }

  preview(text: string | null): string {
    if (!text) return 'No messages yet';
    return text.length > 72 ? `${text.slice(0, 72)}…` : text;
  }

  private loadContacts(): void {
    this.loadingContacts.set(true);
    this.messageService.getContacts().subscribe({
      next: ({ contacts }) => {
        this.contacts.set(contacts);
        this.loadingContacts.set(false);
        const selectedId = this.selectedContact()?.id;
        const matching = selectedId ? contacts.find((item) => item.id === selectedId) : null;
        if (matching) {
          this.selectedContact.set(matching);
          return;
        }
        const preferred = contacts.find((item) => item.unreadCount > 0) || contacts.find((item) => item.latestMessageAt) || contacts[0];
        if (preferred) this.selectContact(preferred);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Message contacts could not be loaded.');
        this.loadingContacts.set(false);
      }
    });
  }

  private loadConversation(contactId: number): void {
    this.loadingConversation.set(true);
    this.errorMessage.set('');
    this.messageService.getConversation(contactId).subscribe({
      next: ({ messages }) => {
        this.messages.set(messages);
        this.loadingConversation.set(false);
        this.contacts.update((items) => items.map((item) => item.id === contactId ? { ...item, unreadCount: 0 } : item));
        const current = this.contacts().find((item) => item.id === contactId);
        if (current) this.selectedContact.set(current);
        this.messageService.refreshUnreadCount();
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Conversation could not be loaded.');
        this.loadingConversation.set(false);
      }
    });
  }

  private loadNotifications(): void {
    this.loadingSecondary.set(true);
    this.messageService.getNotifications().subscribe({
      next: ({ notifications }) => {
        this.notifications.set(notifications);
        this.loadingSecondary.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Notifications could not be loaded.');
        this.loadingSecondary.set(false);
      }
    });
  }

  private loadBroadcasts(showLoading = true): void {
    if (showLoading) this.loadingSecondary.set(true);
    this.messageService.getBroadcasts().subscribe({
      next: ({ broadcasts }) => {
        this.broadcasts.set(broadcasts);
        this.loadingSecondary.set(false);
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Broadcast history could not be loaded.');
        this.loadingSecondary.set(false);
      }
    });
  }

  private updateContactPreview(contactId: number, body: string, createdAt: string, isMine: boolean): void {
    this.contacts.update((items) => {
      const updated = items.map((item) => item.id === contactId
        ? { ...item, latestMessage: body, latestMessageAt: createdAt, latestMessageIsMine: isMine }
        : item);
      return updated.sort((a, b) => {
        if (!a.latestMessageAt && !b.latestMessageAt) return a.displayName.localeCompare(b.displayName);
        if (!a.latestMessageAt) return 1;
        if (!b.latestMessageAt) return -1;
        return new Date(b.latestMessageAt).getTime() - new Date(a.latestMessageAt).getTime();
      });
    });
    const selected = this.contacts().find((item) => item.id === contactId);
    if (selected) this.selectedContact.set(selected);
  }

  private clearMessages(): void {
    this.errorMessage.set('');
    this.successMessage.set('');
  }
}
