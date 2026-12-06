import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { RequireAppRoles } from '../../auth/roles.decorator';
import { NotificationsService } from '../../notifications/notifications.service';

type AuthRequest = {
  user?: Record<string, unknown>;
};

@Controller()
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @RequireAppRoles()
  @Get('notifications')
  async listNotifications(@Req() req: AuthRequest) {
    const ownerId =
      (req.user?.preferred_username as string) || (req.user?.username as string);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    const notifications = await this.notificationsService.listByUser(ownerId);
    return { notifications };
  }

  @RequireAppRoles()
  @Post('notifications/:notificationId/read')
  async markNotificationRead(
    @Param('notificationId') notificationId: string,
    @Req() req: AuthRequest,
  ) {
    const ownerId =
      (req.user?.preferred_username as string) || (req.user?.username as string);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!notificationId) {
      throw new HttpException({ error: 'Missing notification' }, HttpStatus.BAD_REQUEST);
    }
    const updated = await this.notificationsService.markRead(notificationId, ownerId);
    if (!updated) {
      throw new HttpException({ error: 'Notification not found' }, HttpStatus.NOT_FOUND);
    }
    return updated;
  }

  @Get('health')
  health() {
    return { status: 'ok', service: 'notifications', time: new Date().toISOString() };
  }

  @Get('notifications/health')
  serviceHealth() {
    return { status: 'ok', service: 'notifications', time: new Date().toISOString() };
  }
}
