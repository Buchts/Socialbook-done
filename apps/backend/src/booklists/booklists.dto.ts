import { IsIn, IsInt, IsString, Matches, Min, ValidateIf } from 'class-validator';

export class CreateBooklistDto {
  @IsString()
  @Matches(/\S/)
  name!: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsString()
  description?: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsIn(['private', 'public', 'unlisted'])
  visibility?: 'private' | 'public' | 'unlisted';

  @ValidateIf((_body, value) => value !== undefined)
  @IsString()
  coverUrl?: string;
}

export class AddBooklistItemDto {
  @IsString()
  @Matches(/\S/)
  bookId!: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsString()
  notes?: string;

  @ValidateIf((_body, value) => value !== undefined)
  @IsInt()
  @Min(0)
  position?: number;
}
