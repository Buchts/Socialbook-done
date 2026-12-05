import { Type } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';

export class ImportDto {
  @IsString()
  query!: string;

  @IsOptional()
  @IsString()
  source?: string;
}

export class CommentDto {
  @IsString()
  message!: string;
}

export class ReplyDto {
  @IsString()
  message!: string;

  @IsString()
  reviewId!: string;
}

export class ProfileImageDto {
  @IsString()
  imageUrl!: string;
}

export class BookReviewDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  rating?: number;

  @IsOptional()
  @IsString()
  review?: string;

  @IsOptional()
  @IsString()
  genre?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  coverUrl?: string;
}

export class FriendDto {
  @IsString()
  friendId!: string;
}

export class CreateReviewDto {
  @IsString()
  user!: string;

  @IsString()
  book!: string;

  @Type(() => Number)
  @IsNumber()
  rating!: number;

  @IsString()
  review!: string;

  @IsString()
  genre!: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  coverUrl?: string;
}

export class AdminUserStatusDto {
  @Type(() => Boolean)
  @IsBoolean()
  enabled!: boolean;
}
