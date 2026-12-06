import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { MAX_PUBLIC_DISPLAY_NAME_LENGTH } from './public-profile';

// The legacy profiles collection is username-keyed with its own unique index.
@Schema({ collection: 'subject_profiles', timestamps: true })
export class Profile {
  @Prop({ required: true, immutable: true, unique: true })
  ownerSubject!: string;

  @Prop({ maxlength: MAX_PUBLIC_DISPLAY_NAME_LENGTH })
  publicDisplayName?: string;

  @Prop()
  imageUrl?: string;
}

export const ProfileSchema = SchemaFactory.createForClass(Profile);
