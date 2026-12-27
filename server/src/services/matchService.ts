import type { AppConfig } from '../config.js';
import {
  bucketForRuns,
  computeInningsSnapshot,
  computeMatchSnapshot,
  generateNextDeliveryOutcome,
  type GeneratedBallInput,
} from '../cricket/engine.js';
import type { DataStore } from '../db/types.js';
import type { PubSubBus } from '../realtime/pubsub.js';
import type { BallRecord, MatchRecord, MatchSnapshot } from '../types.js';
import { type AiService, generateBaselineBallCommentary } from './aiService.js';
import type { PushService } from './pushService.js';

export class MatchService {
  private readonly store: DataStore;
  private readonly pubsub: PubSubBus;
  private readonly aiService: AiService;
  private readonly pushService: PushService;
  private readonly config: AppConfig;
  private simulatorTimer: NodeJS.Timeout | null = null;
  private readonly matchLocks = new Map<string, Promise<unknown>>();
  private readonly snapshotCache = new Map<string, { snapshot: MatchSnapshot; ts: number }>();
  private readonly inflightSnapshots = new Map<string, Promise<MatchSnapshot | null>>();
  private readonly unsubscribePubSub: () => void;

  constructor(
    store: DataStore,
    pubsub: PubSubBus,
    aiService: AiService,
    pushService: PushService,
    config: AppConfig
  ) {
    this.store = store;
    this.pubsub = pubsub;
    this.aiService = aiService;
    this.pushService = pushService;
    this.config = config;

    this.unsubscribePubSub = this.pubsub.subscribe((event) => {
      if (event.type === 'ball' || event.type === 'match_state') {
        this.snapshotCache.set(event.matchId, { snapshot: event.match, ts: Date.now() });
      } else if (event.type === 'innings_summary' || event.type === 'commentary_update') {
        this.snapshotCache.delete(event.matchId);
      }
    });
  }

  private withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.matchLocks.get(matchId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.then(
      () => undefined,
      () => undefined
    );
    this.matchLocks.set(matchId, tail);
    return next;
  }

  async getMatchSnapshot(matchId: string): Promise<MatchSnapshot | null> {
    const cached = this.snapshotCache.get(matchId);
    if (cached && Date.now() - cached.ts < 5000) {
      return cached.snapshot;
    }

    const inflight = this.inflightSnapshots.get(matchId);
    if (inflight) return inflight;

    const loader = (async () => {
      const match = await this.store.getMatch(matchId);
      if (!match) return null;
      const [balls, summaries] = await Promise.all([
        this.store.getEditionBalls(matchId, match.edition),
        this.store.getInningsSummaries(matchId, match.edition),
      ]);
      const snap = computeMatchSnapshot(match, balls, summaries);
      this.snapshotCache.set(matchId, { snapshot: snap, ts: Date.now() });
      return snap;
    })().finally(() => {
      this.inflightSnapshots.delete(matchId);
    });

    this.inflightSnapshots.set(matchId, loader);
    return loader;
  }

  async listMatchSnapshots(): Promise<MatchSnapshot[]> {
    const matches = await this.store.listMatches();
    return Promise.all(
      matches.map(async (m) => {
        const snap = await this.getMatchSnapshot(m.id);
        return snap!;
      })
    );
  }

  startDemoSimulator(): void {
    if (!this.config.simulatorEnabled || this.simulatorTimer) return;

    // Emit an opening ball shortly after boot if demo has 0 balls yet, then tick continuously
    setTimeout(() => {
      void this.tickDemoSimulator();
    }, 300);

    this.simulatorTimer = setInterval(() => {
      void this.tickDemoSimulator();
    }, this.config.simulatorIntervalMs);
  }

  stopDemoSimulator(): void {
    if (this.simulatorTimer) {
      clearInterval(this.simulatorTimer);
      this.simulatorTimer = null;
    }
    this.unsubscribePubSub();
  }

  private async tickDemoSimulator(): Promise<void> {
    try {
      const leaseTtl = Math.max(4000, this.config.simulatorIntervalMs * 2);
      const isLeader = await this.pubsub.tryAcquireSimulatorLease('demo', leaseTtl);
      if (!isLeader) return;

      const match = await this.store.getMatch('demo');
      if (!match || !match.simulatorRunning) return;

      await this.deliverNextBall('demo');
    } catch {
      // Keep simulator loop alive across transient errors
    }
  }

  async deliverNextBall(
    matchId: string,
    custom?: GeneratedBallInput
  ): Promise<{ ball: BallRecord; match: MatchSnapshot }> {
    return this.withMatchLock(matchId, async () => {
      let match = await this.store.getMatch(matchId);
      if (!match) {
        throw new Error(`Match ${matchId} not found`);
      }

      // Seamless infinite loop on completed demo/simulated matches while keeping seq monotonic
      if (match.status === 'completed') {
        match = await this.store.updateMatch(matchId, {
          edition: match.edition + 1,
          currentInnings: 1,
          battingFirst: match.battingFirst === 'A' ? 'B' : 'A',
          status: 'live',
          resultText: null,
        });
      }

      let editionBalls = await this.store.getEditionBalls(matchId, match.edition);
      let inn1 = computeInningsSnapshot(match, 1, editionBalls, null);

      if (match.currentInnings === 1 && inn1.completed) {
        match = await this.store.updateMatch(matchId, {
          currentInnings: 2,
          status: 'live',
        });
      }

      const activeInnings = match.currentInnings;
      const target = activeInnings === 2 ? inn1.runs + 1 : null;
      const inningsBalls = editionBalls.filter((b) => b.innings === activeInnings);

      const outcome = generateNextDeliveryOutcome(
        match,
        activeInnings,
        inningsBalls,
        target,
        custom
      );

      const activeTeam =
        activeInnings === 1
          ? match.battingFirst === 'A'
            ? match.teamA.shortName
            : match.teamB.shortName
          : match.battingFirst === 'A'
            ? match.teamB.shortName
            : match.teamA.shortName;

      const baselineCommentary = generateBaselineBallCommentary(
        {
          seq: match.lastSeq + 1,
          oversDisplay: outcome.oversDisplay,
          batsman: outcome.batsman,
          bowler: outcome.bowler,
          runs: outcome.runs,
          extras: outcome.extras,
          extraType: outcome.extraType,
          isWicket: outcome.isWicket,
          wicketType: outcome.wicketType,
          fielder: outcome.fielder,
          totalRuns: outcome.totalRuns,
          totalWickets: outcome.totalWickets,
        },
        activeTeam
      );

      const { ball, match: updatedMatch } = await this.store.appendBall({
        matchId,
        edition: match.edition,
        innings: activeInnings,
        over: outcome.over,
        ballInOver: outcome.ballInOver,
        batsman: outcome.batsman,
        nonStriker: outcome.nonStriker,
        bowler: outcome.bowler,
        runs: outcome.runs,
        extras: outcome.extras,
        extraType: outcome.extraType,
        isLegal: outcome.isLegal,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType,
        dismissedBatter: outcome.dismissedBatter,
        fielder: outcome.fielder,
        totalRuns: outcome.totalRuns,
        totalWickets: outcome.totalWickets,
        oversDisplay: outcome.oversDisplay,
        runRate: outcome.runRate,
        commentary: baselineCommentary,
        commentarySource: 'fallback',
      });

      match = updatedMatch;
      editionBalls = [...editionBalls, ball];

      // Check if an over just completed (6 legal deliveries in this over)
      const ballsInThisOver = editionBalls.filter(
        (b) => b.innings === activeInnings && b.over === ball.over
      );
      const legalInThisOver = ballsInThisOver.filter((b) => b.isLegal).length;

      if (ball.isLegal && legalInThisOver === 6) {
        const overRuns = ballsInThisOver.reduce((sum, b) => sum + b.runs + b.extras, 0);
        const actualBucket = bucketForRuns(overRuns);
        await this.store.scoreOverPredictions(
          matchId,
          match.edition,
          activeInnings,
          ball.over,
          overRuns,
          actualBucket
        );
        const leaderboard = await this.store.getLeaderboard(matchId);
        await this.pubsub.publish({
          type: 'predictions_scored',
          matchId,
          edition: match.edition,
          innings: activeInnings,
          over: ball.over,
          actualRuns: overRuns,
          actualBucket,
          leaderboard,
        });
      }

      // Check innings/match transitions
      inn1 = computeInningsSnapshot(match, 1, editionBalls, null);
      const inn2 =
        activeInnings === 2
          ? computeInningsSnapshot(match, 2, editionBalls, inn1.runs + 1)
          : null;

      let completedInningsNum: 1 | 2 | null = null;
      if (activeInnings === 1 && inn1.completed) {
        completedInningsNum = 1;
        match = await this.store.updateMatch(matchId, {
          currentInnings: 2,
          status: 'live',
        });
      } else if (activeInnings === 2 && inn2 && inn2.completed) {
        completedInningsNum = 2;
        const t1Score = inn1.runs;
        const t2Score = inn2.runs;
        let resultText = 'Match Tied!';
        if (t2Score > t1Score) {
          const wicketsLeft = Math.max(1, 10 - inn2.wickets);
          resultText = `${inn2.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
        } else if (t1Score > t2Score) {
          const margin = t1Score - t2Score;
          resultText = `${inn1.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
        }
        match = await this.store.updateMatch(matchId, {
          status: 'completed',
          resultText,
        });
      }

      let summaries = await this.store.getInningsSummaries(matchId, match.edition);
      let snapshot = computeMatchSnapshot(match, editionBalls, summaries);

      // Publish the ball immediately (<50ms, never waiting on LLM!)
      await this.pubsub.publish({
        type: 'ball',
        seq: ball.seq,
        matchId,
        ball,
        match: snapshot,
      });

      // Trigger G2 innings summary if an innings just finished
      if (completedInningsNum !== null) {
        const finishedInn = completedInningsNum === 1 ? inn1 : inn2!;
        const fallbackSummary = await this.aiService.generateInningsSummary(finishedInn, snapshot);
        const savedSummary = await this.store.upsertInningsSummary({
          matchId,
          edition: match.edition,
          innings: completedInningsNum,
          battingTeam: finishedInn.battingTeam,
          bowlingTeam: finishedInn.bowlingTeam,
          runs: finishedInn.runs,
          wickets: finishedInn.wickets,
          overs: finishedInn.overs,
          summary: fallbackSummary.summary,
          highlights: fallbackSummary.highlights,
          source: fallbackSummary.source,
        });
        await this.pubsub.publish({
          type: 'innings_summary',
          matchId,
          summary: savedSummary,
        });
      }

      // Non-blocking background tasks: LLM commentary enhancement + wicket push notifications
      void this.runPostBallAsyncTasks(match, ball, activeTeam, snapshot);

      return { ball, match: snapshot };
    });
  }

  async simulateRestOfOver(matchId: string): Promise<{ balls: BallRecord[]; match: MatchSnapshot }> {
    const balls: BallRecord[] = [];
    let latestSnapshot: MatchSnapshot | null = null;
    for (let i = 0; i < 12; i += 1) {
      const res = await this.deliverNextBall(matchId);
      balls.push(res.ball);
      latestSnapshot = res.match;
      if (res.ball.isLegal && res.ball.ballInOver === 6) break;
      if (res.match.status === 'completed') break;
    }
    return {
      balls,
      match: latestSnapshot || (await this.getMatchSnapshot(matchId))!,
    };
  }

  async resetMatch(matchId: string): Promise<MatchSnapshot> {
    return this.withMatchLock(matchId, async () => {
      const match = await this.store.getMatch(matchId);
      if (!match) throw new Error(`Match ${matchId} not found`);

      const updated = await this.store.updateMatch(matchId, {
        edition: match.edition + 1,
        currentInnings: 1,
        battingFirst: match.battingFirst === 'A' ? 'B' : 'A',
        status: 'live',
        resultText: null,
      });
      const snapshot = computeMatchSnapshot(updated, [], []);
      await this.pubsub.publish({
        type: 'match_state',
        matchId,
        match: snapshot,
      });
      return snapshot;
    });
  }

  private async runPostBallAsyncTasks(
    match: MatchRecord,
    ball: BallRecord,
    battingTeam: string,
    snapshot: MatchSnapshot
  ): Promise<void> {
    try {
      if (this.aiService.providerName !== 'deterministic') {
        const aiResult = await this.aiService.generateBallCommentary(ball, battingTeam);
        if (aiResult.source === 'llm' && aiResult.commentary !== ball.commentary) {
          await this.store.updateBallCommentary(
            match.id,
            ball.seq,
            aiResult.commentary,
            'llm'
          );
          await this.pubsub.publish({
            type: 'commentary_update',
            matchId: match.id,
            edition: ball.edition,
            seq: ball.seq,
            commentary: aiResult.commentary,
            source: 'llm',
          });
        }
      }
    } catch {
      // Never propagate background AI errors
    }

    try {
      if (ball.isWicket) {
        await this.pushService.notifyWicket(snapshot, ball);
      }
    } catch {
      // Never propagate push notification errors
    }
  }
}
