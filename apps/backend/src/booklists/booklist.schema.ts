import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BooklistDocument = HydratedDocument<Booklist>;

@Schema({ timestamps: true })
export class Booklist {
  @Prop()
  ownerId?: string;

  @Prop({ type: String, required: true, immutable: true })
  ownerSubject?: string;

  @Prop()
  ownerUsername?: string;

  @Prop({ required: true })
  name!: string;

  @Prop()
  description?: string;

  @Prop({ default: 'private', enum: ['public', 'private', 'unlisted'] })
  visibility?: 'public' | 'private' | 'unlisted';

  @Prop({ default: false })
  publicationConfirmed?: boolean;

  @Prop()
  coverUrl?: string;

  @Prop({ default: 0 })
  totalItems?: number;

  @Prop()
  mutationLock?: string;
}

export const BooklistSchema = SchemaFactory.createForClass(Booklist);
BooklistSchema.index({ ownerSubject: 1, updatedAt: -1 });
BooklistSchema.index({ ownerUsername: 1, visibility: 1, publicationConfirmed: 1, updatedAt: -1 });
