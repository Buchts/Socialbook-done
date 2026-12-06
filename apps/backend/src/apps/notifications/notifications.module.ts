import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { KeycloakAuthGuard } from '../../auth/keycloak.guard';
import { DatabaseModule } from '../../database/database.module';
import { NotificationConsumer } from '../../notifications/notification-consumer.service';
import { NotificationsModule } from '../../notifications/notifications.module';
import { QueueModule } from '../../queue/queue.module';
import { NotificationsController } from './notifications.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    NotificationsModule,
    QueueModule,
  ],
  controllers: [NotificationsController],
  providers: [KeycloakAuthGuard, NotificationConsumer],
})
export class NotificationsApiModule {}
