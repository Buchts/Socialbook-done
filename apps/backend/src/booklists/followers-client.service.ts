import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class FollowersClientService {
  private readonly logger = new Logger(FollowersClientService.name);

  async listFollowers(username: string): Promise<string[]> {
    const key = process.env.INTERNAL_API_KEY;
    if (!key) return [];
    const base = process.env.SOCIAL_SERVICE_URL || 'http://socialbook-social:5000';
    const url = new URL('/api/internal/followers/' + encodeURIComponent(username), base);
    try {
      const response = await fetch(url, {
        headers: { authorization: 'Bearer ' + key },
        signal: AbortSignal.timeout(2000),
      });
      if (!response.ok) throw new Error('Social service returned ' + response.status);
      const { followers } = await response.json() as { followers: string[] };
      return followers;
    } catch {
      this.logger.warn('Follower list was unavailable for a booklist update');
      return [];
    }
  }
}
