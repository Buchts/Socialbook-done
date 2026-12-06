import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { EventTopic, QueueService } from '../queue/queue.service';
import { NotificationsService } from './notifications.service';

@Injectable()
export class NotificationConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationConsumer.name);
  private stopped = false;

  constructor(
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (this.queue.configured) void this.consume();
  }

  onModuleDestroy() {
    this.stopped = true;
  }

  handleEvent(topic: EventTopic, id: string, payload: Record<string, unknown>) {
    if (topic === 'review.commented') {
      return this.notifications.createFromEvent(id, {
        user: payload.targetUser as string,
        actor: payload.user as string,
        message: payload.parentCommentId ? 'replied to your comment' : 'commented on your review',
        type: 'review.commented',
        reviewId: payload.reviewId as string,
        commentId: payload.commentId as string,
      });
    }
    return this.notifications.createFromEvent(id, {
      user: payload.targetUser as string,
      actor: payload.ownerId as string,
      message: payload.message as string,
      type: 'booklist.updated',
      booklistId: payload.booklistId as string,
    });
  }

  private async consume() {
    while (!this.stopped) {
      try {
        await this.queue.startNotificationConsumer(this.handleEvent.bind(this));
      } catch {
        this.logger.warn('Notification consumer is waiting for RabbitMQ');
      }
      if (!this.stopped) await delay(2000, undefined, { ref: false });
    }
  }
}
