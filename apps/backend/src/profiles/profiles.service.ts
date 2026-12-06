import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Profile } from './profile.schema';

const publicFields = 'ownerSubject publicDisplayName imageUrl -_id';

@Injectable()
export class ProfilesService {
  constructor(@InjectModel(Profile.name) private readonly profileModel: Model<Profile>) {}

  async findBySubject(ownerSubject: string) {
    if (!ownerSubject.trim()) return null;
    return this.profileModel.findOne({ ownerSubject }).select(publicFields).lean().exec();
  }

  async findBySubjects(subjects: string[]) {
    if (!subjects.length) return [];
    return this.profileModel.find({ ownerSubject: { $in: subjects } })
      .select(publicFields).lean().exec();
  }

  async upsertImage(ownerSubject: string, imageUrl: string) {
    if (!ownerSubject.trim()) return null;
    await this.profileModel.init();
    const filter = { ownerSubject };
    const update = { $set: { imageUrl } };
    const options = { new: true, runValidators: true };

    try {
      return await this.profileModel.findOneAndUpdate(filter, update, { ...options, upsert: true })
        .select(publicFields).lean().exec();
    } catch (error) {
      // If two first writes collide on the unique subject, update the winner's row.
      if (
        !(error instanceof Error) || !('code' in error) || error.code !== 11000
        || !('keyPattern' in error) || !error.keyPattern
        || typeof error.keyPattern !== 'object' || !('ownerSubject' in error.keyPattern)
      ) {
        throw error;
      }
      return this.profileModel.findOneAndUpdate(filter, update, options)
        .select(publicFields).lean().exec();
    }
  }
}
