import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { Booklist } from './booklist.schema';
import { BooklistItem } from './booklist-item.schema';

type CreateBooklistPayload = {
  name: string;
  description?: string;
  visibility?: 'public' | 'private' | 'unlisted';
  coverUrl?: string;
};

type AddBooklistItemPayload = {
  bookId: string;
  notes?: string;
  position?: number;
};

const unlocked = { mutationLock: { $exists: false } };
const publicVisibility = {
  visibility: 'public',
  publicationConfirmed: true,
  ownerSubject: { $type: 'string', $regex: /\S/ },
  ...unlocked,
} as const;

function hasSubject(subject: unknown): subject is string {
  return typeof subject === 'string' && subject.trim().length > 0;
}

function isConfirmedPublic(list: Booklist): boolean {
  return list.visibility === 'public' && list.publicationConfirmed === true && hasSubject(list.ownerSubject);
}

function listSummary(list: Booklist & { _id: unknown }) {
  return {
    id: String(list._id),
    name: list.name,
    description: list.description ?? '',
    ...(list.coverUrl === undefined ? {} : { coverUrl: list.coverUrl }),
    ...(list.ownerUsername === undefined ? {} : { ownerUsername: list.ownerUsername }),
    totalItems: list.totalItems ?? 0,
    visibility: list.visibility ?? 'private',
  };
}

function itemSummary(item: BooklistItem, isOwner: boolean) {
  return {
    bookId: item.bookId,
    position: item.position ?? 0,
    ...(isOwner && item.notes !== undefined ? { notes: item.notes } : {}),
  };
}

// A Mongo equality query can also match an element of an array. Authorize only
// an exact, scalar subject value, including at the final write boundary.
function ownedBy(ownerSubject: string) {
  return { ownerSubject: { $eq: ownerSubject, $not: { $type: 'array' as const } } };
}

@Injectable()
export class BooklistsService {
  constructor(
    @InjectModel(Booklist.name) private readonly booklistModel: Model<Booklist>,
    @InjectModel(BooklistItem.name) private readonly itemModel: Model<BooklistItem>,
  ) {}

  async create(ownerSubject: string, payload: CreateBooklistPayload, ownerUsername?: string) {
    const visibility = payload.visibility ?? 'private';
    const created = await this.booklistModel.create({
      ownerSubject,
      ownerUsername,
      name: payload.name,
      description: payload.description,
      visibility,
      publicationConfirmed: visibility === 'public',
      coverUrl: payload.coverUrl,
      totalItems: 0,
    });
    return listSummary(created);
  }

  async findByOwner(ownerSubject: string) {
    if (!hasSubject(ownerSubject)) return [];
    const lists = await this.booklistModel
      .find({ ...ownedBy(ownerSubject), ...unlocked })
      .sort({ updatedAt: -1 })
      .lean()
      .exec();
    return lists.map(listSummary);
  }

  async findPublicByOwner(ownerUsername: string) {
    if (!ownerUsername) return [];
    const lists = await this.booklistModel
      .find({ ownerUsername, ...publicVisibility })
      .sort({ updatedAt: -1 })
      .lean()
      .exec();
    return lists.filter(isConfirmedPublic).map(listSummary);
  }

  async searchPublicLists(query: string, limit = 12) {
    const normalized = query.trim();
    if (!normalized) return [];
    const regex = new RegExp(normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const lists = await this.booklistModel
      .find({
        ...publicVisibility,
        $or: [{ name: regex }, { description: regex }, { ownerUsername: regex }],
      })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean()
      .exec();
    return lists.filter(isConfirmedPublic).map(listSummary);
  }

  async listItems(booklistId: string, ownerSubject?: string) {
    if (!isObjectIdOrHexString(booklistId)) return null;
    const parent = await this.booklistModel.findOne({ _id: booklistId, ...unlocked }).lean().exec();
    if (!parent) return null;
    const isOwner = hasSubject(ownerSubject) && parent.ownerSubject === ownerSubject;
    if (!isOwner && !isConfirmedPublic(parent)) return null;

    const items = await this.itemModel.find({ booklistId: String(parent._id) })
      .sort({ position: 1, addedAt: -1 })
      .lean()
      .exec();

    // A write may have started while reading children. Conceal an unavailable
    // parent and any data read during a failed or incomplete mutation.
    const current = await this.booklistModel.findOne({ _id: parent._id, ...unlocked }).lean().exec();
    if (!current || (isOwner ? current.ownerSubject !== ownerSubject : !isConfirmedPublic(current))) {
      return null;
    }
    return items.map((item) => itemSummary(item, isOwner));
  }

  async addItem(booklistId: string, ownerSubject: string, payload: AddBooklistItemPayload) {
    const mutation = await this.beginMutation(booklistId, ownerSubject);
    if (!mutation) return null;

    const item = await this.itemModel.create({
      booklistId: String(mutation._id),
      bookId: payload.bookId,
      addedBySubject: ownerSubject,
      position: payload.position ?? 0,
      notes: payload.notes,
    });
    const updated = await this.booklistModel.updateOne(
      mutation,
      { $inc: { totalItems: 1 }, $unset: { mutationLock: 1 } },
    ).exec();
    if (updated.matchedCount !== 1) {
      throw new ServiceUnavailableException('Booklist update could not be completed');
    }
    return itemSummary(item, true);
  }

  async deleteList(booklistId: string, ownerSubject: string) {
    const mutation = await this.beginMutation(booklistId, ownerSubject);
    if (!mutation) return false;

    const children = await this.itemModel.deleteMany({ booklistId: String(mutation._id) }).exec();
    if (!children.acknowledged) {
      throw new ServiceUnavailableException('Booklist deletion could not be completed');
    }
    const deleted = await this.booklistModel.deleteOne(mutation).exec();
    if (deleted.deletedCount !== 1) {
      throw new ServiceUnavailableException('Booklist deletion could not be completed');
    }
    return true;
  }

  private async beginMutation(booklistId: string, ownerSubject: string) {
    if (!isObjectIdOrHexString(booklistId) || !hasSubject(ownerSubject)) return null;
    const owned = { _id: booklistId, ...ownedBy(ownerSubject) };
    const mutationLock = randomUUID();
    // The standalone database cannot atomically write both collections.
    // Keep an incomplete operation locked until its outcome is reconciled.
    const parent = await this.booklistModel.findOneAndUpdate(
      { ...owned, ...unlocked },
      { $set: { mutationLock } },
      { new: true, timestamps: false },
    ).lean().exec();
    if (parent) return { ...owned, _id: parent._id, mutationLock };

    const existing = await this.booklistModel.findOne(owned).lean().exec();
    if (existing) throw new ConflictException('Booklist mutation already in progress');
    return null;
  }
}
