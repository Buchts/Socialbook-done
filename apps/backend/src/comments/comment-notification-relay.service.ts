import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { QueueService } from '../queue/queue.service';
import { CommentsService } from './comments.service';

@Injectable()
export class CommentNotificationRelay implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CommentNotificationRelay.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly comments: CommentsService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit() {
    if (this.queue.configured) {
      this.timer = setInterval(() => void this.flush(), 1000);
    }
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async flush() {
    // Without a broker the events must stay pending (they are delivered once
    // RabbitMQ is configured), so never touch the outbox.
    if (this.running || !this.queue.configured) return;
    this.running = true;
    try {
      for (const comment of await this.comments.pendingNotifications(50)) {
        const id = comment._id.toString();
        const accepted = await this.queue.publishReviewCommented({
          commentId: id,
          reviewId: comment.reviewId,
          parentCommentId: comment.parentCommentId,
          user: comment.user,
          targetUser: comment.notificationTarget,
        }, id);
        if (accepted) {
          await this.comments.markNotificationPublished(comment._id);
        } else {
          // The event failed schema validation and never will pass: park it so
          // it does not block every later comment in the outbox.
          this.logger.warn(`Comment ${id} produced an invalid event; marking notification failed`);
          await this.comments.markNotificationFailed(comment._id);
        }
      }
    } catch {
      this.logger.warn('Comment events remain pending and will be retried');
    } finally {
      this.running = false;
    }
  }
}
