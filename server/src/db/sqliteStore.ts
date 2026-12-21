import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEMO_TEAM_A, DEMO_TEAM_B, scorePredictionBucket } from '../cricket/engine.js';
import type {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
  PushSubscriptionRecord,
  TeamInfo,
  UserRecord,
} from '../types.js';
import {
  ConflictError,
  NotFoundError,
  type AppendBallInput,
  type CreateChatInput,
  type CreatePredictionInput,
  type CreateUserInput,
  type DataStore,
  type MatchUpdatePatch,
  type UpsertSummaryInput,
} from './types.js';

export class SqliteStore implements DataStore {
  public readonly kind = 'sqlite' as const;
  private db!: DatabaseSync;
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async init(): Promise<void> {
    if (this.filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    }
    this.db = new DatabaseSync(this.filePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('fan', 'admin')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        short_title TEXT NOT NULL,
        venue TEXT NOT NULL,
        format TEXT NOT NULL,
        overs_limit INTEGER NOT NULL,
        team_a_json TEXT NOT NULL,
        team_b_json TEXT NOT NULL,
        status TEXT NOT NULL,
        edition INTEGER NOT NULL DEFAULT 1,
        current_innings INTEGER NOT NULL DEFAULT 1,
        batting_first TEXT NOT NULL DEFAULT 'A',
        last_seq INTEGER NOT NULL DEFAULT 0,
        simulator_running INTEGER NOT NULL DEFAULT 1,
        result_text TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        edition INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        batsman TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        runs INTEGER NOT NULL,
        extras INTEGER NOT NULL,
        extra_type TEXT,
        is_legal INTEGER NOT NULL,
        is_wicket INTEGER NOT NULL,
        wicket_type TEXT,
        dismissed_batter TEXT,
        fielder TEXT,
        total_runs INTEGER NOT NULL,
        total_wickets INTEGER NOT NULL,
        overs_display TEXT NOT NULL,
        run_rate REAL NOT NULL,
        commentary TEXT NOT NULL,
        commentary_source TEXT NOT NULL DEFAULT 'fallback',
        timestamp TEXT NOT NULL,
        UNIQUE(match_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_edition ON balls(match_id, edition, seq);

      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        edition INTEGER NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
        status TEXT NOT NULL DEFAULT 'pending',
        actual_runs INTEGER,
        actual_bucket TEXT,
        points INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        scored_at TEXT,
        UNIQUE(match_id, edition, user_id, innings, over_num)
      );
      CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions(match_id, edition, innings, over_num, status);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        edition INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        batting_team TEXT NOT NULL,
        bowling_team TEXT NOT NULL,
        runs INTEGER NOT NULL,
        wickets INTEGER NOT NULL,
        overs TEXT NOT NULL,
        summary TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'fallback',
        created_at TEXT NOT NULL,
        UNIQUE(match_id, edition, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        match_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
    }
  }

  async ping(): Promise<boolean> {
    const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  private mapUser(row: Record<string, unknown>): UserRecord {
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      passwordHash: String(row.password_hash),
      role: row.role as UserRecord['role'],
      createdAt: String(row.created_at),
    };
  }

  private mapMatch(row: Record<string, unknown>): MatchRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      shortTitle: String(row.short_title),
      venue: String(row.venue),
      format: String(row.format),
      oversLimit: Number(row.overs_limit),
      teamA: JSON.parse(String(row.team_a_json)) as TeamInfo,
      teamB: JSON.parse(String(row.team_b_json)) as TeamInfo,
      status: row.status as MatchRecord['status'],
      edition: Number(row.edition),
      currentInnings: Number(row.current_innings) as 1 | 2,
      battingFirst: row.batting_first as 'A' | 'B',
      lastSeq: Number(row.last_seq),
      simulatorRunning: Boolean(row.simulator_running),
      resultText: row.result_text ? String(row.result_text) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapBall(row: Record<string, unknown>): BallRecord {
    return {
      id: String(row.id),
      matchId: String(row.match_id),
      edition: Number(row.edition),
      seq: Number(row.seq),
      innings: Number(row.innings) as 1 | 2,
      over: Number(row.over_num),
      ballInOver: Number(row.ball_in_over),
      batsman: String(row.batsman),
      nonStriker: String(row.non_striker),
      bowler: String(row.bowler),
      runs: Number(row.runs),
      extras: Number(row.extras),
      extraType: (row.extra_type ? String(row.extra_type) : null) as BallRecord['extraType'],
      isLegal: Boolean(row.is_legal),
      isWicket: Boolean(row.is_wicket),
      wicketType: (row.wicket_type ? String(row.wicket_type) : null) as BallRecord['wicketType'],
      dismissedBatter: row.dismissed_batter ? String(row.dismissed_batter) : null,
      fielder: row.fielder ? String(row.fielder) : null,
      totalRuns: Number(row.total_runs),
      totalWickets: Number(row.total_wickets),
      oversDisplay: String(row.overs_display),
      runRate: Number(row.run_rate),
      commentary: String(row.commentary),
      commentarySource: (String(row.commentary_source) === 'llm' ? 'llm' : 'fallback'),
      timestamp: String(row.timestamp),
    };
  }

  private mapPrediction(row: Record<string, unknown>): PredictionRecord {
    return {
      id: String(row.id),
      matchId: String(row.match_id),
      edition: Number(row.edition),
      userId: String(row.user_id),
      userName: String(row.user_name),
      innings: Number(row.innings) as 1 | 2,
      over: Number(row.over_num),
      bucket: row.bucket as PredictionBucket,
      status: row.status as 'pending' | 'scored',
      actualRuns: row.actual_runs !== null && row.actual_runs !== undefined ? Number(row.actual_runs) : null,
      actualBucket: row.actual_bucket ? (String(row.actual_bucket) as PredictionBucket) : null,
      points: Number(row.points),
      createdAt: String(row.created_at),
      scoredAt: row.scored_at ? String(row.scored_at) : null,
    };
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const email = input.email.trim().toLowerCase();
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    try {
      this.db
        .prepare(
          'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(id, email, input.name.trim(), input.passwordHash, input.role, createdAt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE')) {
        throw new ConflictError('An account with this email already exists.');
      }
      throw err;
    }
    return {
      id,
      email,
      name: input.name.trim(),
      passwordHash: input.passwordHash,
      role: input.role,
      createdAt,
    };
  }

  async upsertSeedUser(input: CreateUserInput): Promise<UserRecord> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.findUserByEmail(email);
    if (existing) {
      this.db
        .prepare('UPDATE users SET name = ?, password_hash = ?, role = ? WHERE id = ?')
        .run(input.name.trim(), input.passwordHash, input.role, existing.id);
      return {
        ...existing,
        name: input.name.trim(),
        passwordHash: input.passwordHash,
        role: input.role,
      };
    }
    return this.createUser(input);
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const row = this.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const row = this.db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  async ensureDemoMatch(oversLimit: number): Promise<MatchRecord> {
    const existing = await this.getMatch('demo');
    if (existing) return existing;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO matches (
          id, title, short_title, venue, format, overs_limit, team_a_json, team_b_json,
          status, edition, current_innings, batting_first, last_seq, simulator_running, result_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', 1, 1, 'A', 0, 1, NULL, ?, ?)`
      )
      .run(
        'demo',
        'India vs Australia — Live Blitz',
        'IND vs AUS',
        'Wankhede Stadium, Mumbai',
        `T${oversLimit}`,
        oversLimit,
        JSON.stringify(DEMO_TEAM_A),
        JSON.stringify(DEMO_TEAM_B),
        now,
        now
      );
    const created = await this.getMatch('demo');
    if (!created) throw new Error('Failed to seed demo match');
    return created;
  }

  async listMatches(): Promise<MatchRecord[]> {
    const rows = this.db.prepare('SELECT * FROM matches ORDER BY created_at ASC').all() as Record<
      string,
      unknown
    >[];
    return rows.map((r) => this.mapMatch(r));
  }

  async getMatch(id: string): Promise<MatchRecord | null> {
    const row = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapMatch(row) : null;
  }

  async updateMatch(id: string, patch: MatchUpdatePatch): Promise<MatchRecord> {
    const current = await this.getMatch(id);
    if (!current) throw new NotFoundError(`Match ${id} not found`);

    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE matches SET
          status = ?,
          edition = ?,
          current_innings = ?,
          batting_first = ?,
          simulator_running = ?,
          result_text = ?,
          overs_limit = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.status ?? current.status,
        patch.edition ?? current.edition,
        patch.currentInnings ?? current.currentInnings,
        patch.battingFirst ?? current.battingFirst,
        patch.simulatorRunning !== undefined
          ? patch.simulatorRunning
            ? 1
            : 0
          : current.simulatorRunning
            ? 1
            : 0,
        patch.resultText !== undefined ? patch.resultText : current.resultText,
        patch.oversLimit ?? current.oversLimit,
        updatedAt,
        id
      );

    return (await this.getMatch(id))!;
  }

  async appendBall(input: AppendBallInput): Promise<{ ball: BallRecord; match: MatchRecord }> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const matchRow = this.db
        .prepare('SELECT * FROM matches WHERE id = ?')
        .get(input.matchId) as Record<string, unknown> | undefined;
      if (!matchRow) throw new NotFoundError(`Match ${input.matchId} not found`);

      const nextSeq = Number(matchRow.last_seq) + 1;
      const id = crypto.randomUUID();
      const timestamp = new Date().toISOString();

      this.db
        .prepare(
          `INSERT INTO balls (
            id, match_id, edition, seq, innings, over_num, ball_in_over,
            batsman, non_striker, bowler, runs, extras, extra_type,
            is_legal, is_wicket, wicket_type, dismissed_batter, fielder,
            total_runs, total_wickets, overs_display, run_rate,
            commentary, commentary_source, timestamp
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.matchId,
          input.edition,
          nextSeq,
          input.innings,
          input.over,
          input.ballInOver,
          input.batsman,
          input.nonStriker,
          input.bowler,
          input.runs,
          input.extras,
          input.extraType,
          input.isLegal ? 1 : 0,
          input.isWicket ? 1 : 0,
          input.wicketType,
          input.dismissedBatter,
          input.fielder,
          input.totalRuns,
          input.totalWickets,
          input.oversDisplay,
          input.runRate,
          input.commentary,
          input.commentarySource,
          timestamp
        );

      this.db
        .prepare('UPDATE matches SET last_seq = ?, updated_at = ? WHERE id = ?')
        .run(nextSeq, timestamp, input.matchId);

      const updatedMatchRow = this.db
        .prepare('SELECT * FROM matches WHERE id = ?')
        .get(input.matchId) as Record<string, unknown>;
      const insertedBallRow = this.db
        .prepare('SELECT * FROM balls WHERE id = ?')
        .get(id) as Record<string, unknown>;

      this.db.exec('COMMIT');
      return {
        ball: this.mapBall(insertedBallRow),
        match: this.mapMatch(updatedMatchRow),
      };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  async getBallsSince(matchId: string, sinceSeq: number, limit = 2000): Promise<BallRecord[]> {
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
      .all(matchId, sinceSeq, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapBall(r));
  }

  async getEditionBalls(matchId: string, edition: number): Promise<BallRecord[]> {
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND edition = ? ORDER BY seq ASC')
      .all(matchId, edition) as Record<string, unknown>[];
    return rows.map((r) => this.mapBall(r));
  }

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'fallback'
  ): Promise<void> {
    this.db
      .prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
      .run(commentary, source, matchId, seq);
  }

  async createPrediction(input: CreatePredictionInput): Promise<PredictionRecord> {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO predictions (
            id, match_id, edition, user_id, user_name, innings, over_num, bucket, status, points, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`
        )
        .run(
          id,
          input.matchId,
          input.edition,
          input.userId,
          input.userName,
          input.innings,
          input.over,
          input.bucket,
          createdAt
        );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE')) {
        throw new ConflictError('You have already submitted a prediction for this over.');
      }
      throw err;
    }

    const row = this.db.prepare('SELECT * FROM predictions WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    return this.mapPrediction(row);
  }

  async getUserPredictions(
    matchId: string,
    edition: number,
    userId: string
  ): Promise<PredictionRecord[]> {
    const rows = this.db
      .prepare(
        'SELECT * FROM predictions WHERE match_id = ? AND edition = ? AND user_id = ? ORDER BY innings ASC, over_num ASC'
      )
      .all(matchId, edition, userId) as Record<string, unknown>[];
    return rows.map((r) => this.mapPrediction(r));
  }

  async scoreOverPredictions(
    matchId: string,
    edition: number,
    innings: 1 | 2,
    over: number,
    actualRuns: number,
    actualBucket: PredictionBucket
  ): Promise<PredictionRecord[]> {
    const pendingRows = this.db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND edition = ? AND innings = ? AND over_num = ? AND status = 'pending'`
      )
      .all(matchId, edition, innings, over) as Record<string, unknown>[];

    if (pendingRows.length === 0) return [];

    const scoredAt = new Date().toISOString();
    const scored: PredictionRecord[] = [];
    const updateStmt = this.db.prepare(
      `UPDATE predictions SET
         status = 'scored',
         actual_runs = ?,
         actual_bucket = ?,
         points = ?,
         scored_at = ?
       WHERE id = ?`
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of pendingRows) {
        const pred = this.mapPrediction(row);
        const pts = scorePredictionBucket(pred.bucket, actualBucket);
        updateStmt.run(actualRuns, actualBucket, pts, scoredAt, pred.id);
        scored.push({
          ...pred,
          status: 'scored',
          actualRuns,
          actualBucket,
          points: pts,
          scoredAt,
        });
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return scored;
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const rows = this.db
      .prepare(
        `SELECT
           user_id,
           user_name,
           SUM(points) AS total_points,
           COUNT(*) AS predictions_count,
           SUM(CASE WHEN points = 10 THEN 1 ELSE 0 END) AS exact_hits,
           SUM(CASE WHEN points = 3 THEN 1 ELSE 0 END) AS close_hits
         FROM predictions
         WHERE match_id = ?
         GROUP BY user_id, user_name
         ORDER BY total_points DESC, exact_hits DESC, predictions_count ASC, user_name ASC
         LIMIT 50`
      )
      .all(matchId) as Record<string, unknown>[];

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: String(r.user_id),
      userName: String(r.user_name),
      points: Number(r.total_points || 0),
      predictionsCount: Number(r.predictions_count || 0),
      exactHits: Number(r.exact_hits || 0),
      closeHits: Number(r.close_hits || 0),
    }));
  }

  async createChatMessage(input: CreateChatInput): Promise<ChatMessageRecord> {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.matchId, input.userId, input.userName, input.userRole, input.text, createdAt);
    return {
      id,
      matchId: input.matchId,
      userId: input.userId,
      userName: input.userName,
      userRole: input.userRole,
      text: input.text,
      createdAt,
    };
  }

  async getRecentChat(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
         ) sub ORDER BY created_at ASC`
      )
      .all(matchId, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: r.user_role as ChatMessageRecord['userRole'],
      text: String(r.text),
      createdAt: String(r.created_at),
    }));
  }

  async upsertInningsSummary(input: UpsertSummaryInput): Promise<InningsSummaryRecord> {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO innings_summaries (
          id, match_id, edition, innings, batting_team, bowling_team,
          runs, wickets, overs, summary, highlights_json, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(match_id, edition, innings) DO UPDATE SET
          summary = excluded.summary,
          highlights_json = excluded.highlights_json,
          source = excluded.source`
      )
      .run(
        id,
        input.matchId,
        input.edition,
        input.innings,
        input.battingTeam,
        input.bowlingTeam,
        input.runs,
        input.wickets,
        input.overs,
        input.summary,
        JSON.stringify(input.highlights),
        input.source,
        createdAt
      );

    const row = this.db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND edition = ? AND innings = ?')
      .get(input.matchId, input.edition, input.innings) as Record<string, unknown>;

    return {
      id: String(row.id),
      matchId: String(row.match_id),
      edition: Number(row.edition),
      innings: Number(row.innings) as 1 | 2,
      battingTeam: String(row.batting_team),
      bowlingTeam: String(row.bowling_team),
      runs: Number(row.runs),
      wickets: Number(row.wickets),
      overs: String(row.overs),
      summary: String(row.summary),
      highlights: JSON.parse(String(row.highlights_json)) as [string, string, string],
      source: String(row.source) === 'llm' ? 'llm' : 'fallback',
      createdAt: String(row.created_at),
    };
  }

  async updateInningsSummaryAI(
    matchId: string,
    edition: number,
    innings: 1 | 2,
    summary: string,
    highlights: [string, string, string],
    source: 'llm' | 'fallback'
  ): Promise<void> {
    this.db
      .prepare(
        `UPDATE innings_summaries SET summary = ?, highlights_json = ?, source = ?
         WHERE match_id = ? AND edition = ? AND innings = ?`
      )
      .run(summary, JSON.stringify(highlights), source, matchId, edition, innings);
  }

  async getInningsSummaries(matchId: string, edition?: number): Promise<InningsSummaryRecord[]> {
    const rows = (
      edition !== undefined
        ? this.db
            .prepare(
              'SELECT * FROM innings_summaries WHERE match_id = ? AND edition = ? ORDER BY innings ASC'
            )
            .all(matchId, edition)
        : this.db
            .prepare(
              'SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY edition DESC, innings ASC'
            )
            .all(matchId)
    ) as Record<string, unknown>[];

    return rows.map((row) => ({
      id: String(row.id),
      matchId: String(row.match_id),
      edition: Number(row.edition),
      innings: Number(row.innings) as 1 | 2,
      battingTeam: String(row.batting_team),
      bowlingTeam: String(row.bowling_team),
      runs: Number(row.runs),
      wickets: Number(row.wickets),
      overs: String(row.overs),
      summary: String(row.summary),
      highlights: JSON.parse(String(row.highlights_json)) as [string, string, string],
      source: String(row.source) === 'llm' ? 'llm' : 'fallback',
      createdAt: String(row.created_at),
    }));
  }

  async savePushSubscription(input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    matchId: string;
  }): Promise<void> {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, match_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           match_id = excluded.match_id`
      )
      .run(id, input.endpoint, input.p256dh, input.auth, input.matchId, createdAt);
  }

  async getPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]> {
    const rows = this.db
      .prepare('SELECT * FROM push_subscriptions WHERE match_id = ?')
      .all(matchId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      matchId: String(r.match_id),
      createdAt: String(r.created_at),
    }));
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
  }
}
