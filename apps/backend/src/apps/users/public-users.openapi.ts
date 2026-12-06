import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  MAX_PROFILE_IMAGE_URL_LENGTH,
  MAX_PUBLIC_DISPLAY_NAME_LENGTH,
  MAX_PUBLIC_USERNAME_LENGTH,
} from '../../profiles/public-profile';

export class PublicProfileResponse {
  @ApiProperty({ maxLength: MAX_PUBLIC_USERNAME_LENGTH, example: 'reader-example' })
  username!: string;

  @ApiPropertyOptional({ maxLength: MAX_PUBLIC_DISPLAY_NAME_LENGTH })
  displayName?: string;

  @ApiPropertyOptional({ format: 'uri', maxLength: MAX_PROFILE_IMAGE_URL_LENGTH })
  imageUrl?: string;
}

export class ReaderSearchResponse {
  @ApiProperty({ type: [PublicProfileResponse] })
  users!: PublicProfileResponse[];
}

export const profileImageRequest = {
  type: 'object' as const,
  additionalProperties: false,
  required: ['imageUrl'],
  properties: {
    imageUrl: {
      type: 'string' as const,
      format: 'uri',
      maxLength: MAX_PROFILE_IMAGE_URL_LENGTH,
      description: 'Public HTTP or HTTPS image URL without credentials, query, or fragment.',
    },
  },
};
