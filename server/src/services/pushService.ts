import webpush from 'web-push';
import type { AppConfig } from '../config.js';
import type { DataStore } from '../db/types.js';
import type { BallRecord, MatchSnapshot } from '../types.js';

export class PushService {
  private readonly enabled: boolean;
  private readonly publicKey: string;
  private readonly store: DataStore;

  constructor(config: AppConfig, store: DataStore) {
    this.store = store;
    this.publicKey = config.vapidPublicKey;
    if (config.vapidPublicKey && config.vapidPrivateKey) {
      webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
      this.enabled = true;
    } else {
      this.enabled = false;
    }
  }

  isWebPushConfigured(): boolean {
    return this.enabled;
  }

  getPublicKey(): string | null {
    return this.enabled ? this.publicKey : null;
  }

  async notifyWicket(match: MatchSnapshot, ball: BallRecord): Promise<void> {
    if (!this.enabled || !ball.isWicket) return;
    const subs = await this.store.getPushSubscriptions(match.id);
    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: `WICKET! ${match.shortTitle}`,
      body: `${ball.batsman} is OUT (${ball.wicketType || 'wicket'})! ${match.battingTeam} ${ball.totalRuns}/${ball.totalWickets} (${ball.oversDisplay} ov)`,
      matchId: match.id,
      seq: ball.seq,
    });

    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload
          );
        } catch (err: unknown) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await this.store.deletePushSubscription(sub.endpoint);
          }
        }
      })
    );
  }
}
