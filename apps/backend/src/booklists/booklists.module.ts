import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { KeycloakAuthGuard } from '../auth/keycloak.guard';
import { OptionalKeycloakAuthGuard } from '../auth/optional-keycloak.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Booklist, BooklistSchema } from './booklist.schema';
import { BooklistItem, BooklistItemSchema } from './booklist-item.schema';
import { BooklistsController } from './booklists.controller';
import { BooklistsService } from './booklists.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booklist.name, schema: BooklistSchema },
      { name: BooklistItem.name, schema: BooklistItemSchema },
    ]),
  ],
  controllers: [BooklistsController],
  providers: [BooklistsService, KeycloakAuthGuard, OptionalKeycloakAuthGuard, RolesGuard],
  exports: [BooklistsService],
})
export class BooklistsModule {}
