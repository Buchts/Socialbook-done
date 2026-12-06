import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Friend, FriendDocument } from './friend.schema';

@Injectable()
export class FriendsService {
  constructor(@InjectModel(Friend.name) private readonly friendModel: Model<FriendDocument>) {}

  async listFriends(ownerId: string) {
    if (!ownerId) return [];
    return this.friendModel.find({ ownerId }).sort({ createdAt: -1 }).lean().exec();
  }

  async addFriend(ownerId: string, friendId: string) {
    if (!ownerId || !friendId) return null;
    // Idempotent: following someone twice returns the existing relation
    // instead of failing on the unique (ownerId, friendId) index.
    return this.friendModel
      .findOneAndUpdate(
        { ownerId, friendId },
        { $setOnInsert: { ownerId, friendId } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();
  }

  async listFollowers(friendId: string) {
    if (!friendId) return [];
    const followers = await this.friendModel.find({ friendId }).sort({ createdAt: -1 }).lean().exec();
    return followers.map((entry) => entry.ownerId).filter(Boolean);
  }
}
