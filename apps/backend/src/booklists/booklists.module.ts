import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booklist, BooklistSchema } from './booklist.schema';
import { BooklistItem, BooklistItemSchema } from './booklist-item.schema';
import { BooklistsService } from './booklists.service';
import { FollowersClientService } from './followers-client.service';
import { QueueModule } from '../queue/queue.module';

@Module({
  imports: [
    QueueModule,
    MongooseModule.forFeature([
      { name: Booklist.name, schema: BooklistSchema },
      { name: BooklistItem.name, schema: BooklistItemSchema },
    ]),
  ],
  providers: [BooklistsService, FollowersClientService],
  exports: [BooklistsService],
})
export class BooklistsModule {}
