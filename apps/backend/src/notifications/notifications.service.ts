import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { Notification, NotificationDocument } from './notification.schema';

type CreateNotificationPayload = {
  user: string;
  actor?: string;
  message?: string;
  reviewId?: string;
  booklistId?: string;
  commentId?: string;
  type?: string;
};

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
  ) {}

  async create(payload: CreateNotificationPayload) {
    const created = await this.notificationModel.create({
      user: payload.user,
      actor: payload.actor,
      message: payload.message,
      reviewId: payload.reviewId,
      booklistId: payload.booklistId,
      commentId: payload.commentId,
      type: payload.type,
      read: false,
    });
    return created.toObject();
  }

  async listByUser(user: string, limit = 50) {
    if (!user) return [];
    return this.notificationModel
      .find({ user })
      .sort({ created_at: -1 })
      .limit(limit)
      .lean()
      .exec();
  }

  async createFromEvent(sourceEventId: string, payload: CreateNotificationPayload) {
    try {
      await this.notificationModel.updateOne(
        { sourceEventId },
        { $setOnInsert: { ...payload, sourceEventId, read: false, created_at: new Date() } },
        { upsert: true, timestamps: false },
      ).exec();
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }

  async markRead(notificationId: string, user: string) {
    if (!isObjectIdOrHexString(notificationId) || !user) return null;
    return this.notificationModel
      .findOneAndUpdate(
        { _id: notificationId, user },
        { $set: { read: true } },
        { new: true },
      )
      .lean()
      .exec();
  }
}
