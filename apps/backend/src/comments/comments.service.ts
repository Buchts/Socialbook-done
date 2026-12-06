import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isObjectIdOrHexString } from 'mongoose';
import { Comment, CommentDocument } from './comment.schema';

type CreateCommentPayload = {
  reviewId: string;
  user: string;
  message: string;
  parentCommentId?: string;
  notificationTarget?: string;
};

@Injectable()
export class CommentsService {
  constructor(@InjectModel(Comment.name) private readonly commentModel: Model<CommentDocument>) {}

  async create(payload: CreateCommentPayload) {
    const created = await this.commentModel.create({
      reviewId: payload.reviewId,
      user: payload.user,
      message: payload.message,
      parentCommentId: payload.parentCommentId,
      ...(payload.notificationTarget && {
        notificationTarget: payload.notificationTarget,
        notificationPending: true,
      }),
    });
    const { notificationTarget, notificationPending, ...comment } = created.toObject();
    return comment;
  }

  async findById(commentId: string) {
    if (!isObjectIdOrHexString(commentId)) return null;
    return this.commentModel.findById(commentId).lean().exec();
  }

  async listByReviewIds(reviewIds: string[]) {
    if (!reviewIds.length) return [];
    return this.commentModel.find({ reviewId: { $in: reviewIds } }).sort({ created_at: 1 }).lean().exec();
  }

  pendingNotifications(limit: number) {
    return this.commentModel.find({ notificationPending: true })
      .select('reviewId user parentCommentId +notificationTarget')
      .sort({ _id: 1 }).limit(limit).lean().exec();
  }

  markNotificationPublished(id: Types.ObjectId) {
    return this.commentModel.updateOne({ _id: id }, {
      $unset: { notificationPending: '', notificationTarget: '' },
    }).exec();
  }

  /** Removes a comment from the outbox whose event can never be published. */
  markNotificationFailed(id: Types.ObjectId) {
    return this.commentModel.updateOne({ _id: id }, {
      $unset: { notificationPending: '' },
      $set: { notificationFailed: true },
    }).exec();
  }
}
