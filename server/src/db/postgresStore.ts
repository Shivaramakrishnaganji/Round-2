import crypto from 'node:crypto';
import { Pool } from 'pg';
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

export class PostgresStore implements DataStore {
  public readonly kind = 'postgres' as const;
  private readonly pool: Pool;

  constructor(connectionString: string) {
    const lower = connectionString.toLowerCase();
    const disableSsl = lower.includes('sslmode=disable');
    const needsSsl =
      !disableSsl &&
      (lower.includes('sslmode=require') ||
        lower.includes('ssl=true') ||
        lower.includes('render.com') ||
        lower.includes('neon.tech') ||
        lower.includes('supabase.') ||
        lower.includes('railway.app') ||
        process.env.DB_SSL === 'true');

    this.pool = new Pool({
      connectionString,
      max: 20,
      idleTimeoutMillis: 30000,
      ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('fan', 'admin')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        short_title TEXT NOT NULL,
        venue TEXT NOT NULL,
        format TEXT NOT NULL,
        overs_limit INTEGER NOT NULL,
        team_a_json JSONB NOT NULL,
        team_b_json JSONB NOT NULL,
        status TEXT NOT NULL,
        edition INTEGER NOT NULL DEFAULT 1,
        current_innings INTEGER NOT NULL DEFAULT 1,
        batting_first TEXT NOT NULL DEFAULT 'A',
        last_seq INTEGER NOT NULL DEFAULT 0,
        simulator_running BOOLEAN NOT NULL DEFAULT TRUE,
        result_text TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
        is_legal BOOLEAN NOT NULL,
        is_wicket BOOLEAN NOT NULL,
        wicket_type TEXT,
        dismissed_batter TEXT,
        fielder TEXT,
        total_runs INTEGER NOT NULL,
        total_wickets INTEGER NOT NULL,
        overs_display TEXT NOT NULL,
        run_rate DOUBLE PRECISION NOT NULL,
        commentary TEXT NOT NULL,
        commentary_source TEXT NOT NULL DEFAULT 'fallback',
        timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(match_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_pg_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_pg_balls_match_edition ON balls(match_id, edition, seq);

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
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        scored_at TIMESTAMPTZ,
        UNIQUE(match_id, edition, user_id, innings, over_num)
      );
      CREATE INDEX IF NOT EXISTS idx_pg_predictions_lookup ON predictions(match_id, edition, innings, over_num, status);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_pg_chat_match_created ON chat_messages(match_id, created_at);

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
        highlights_json JSONB NOT NULL,
        source TEXT NOT NULL DEFAULT 'fallback',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(match_id, edition, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        match_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<boolean> {
    const res = await this.pool.query('SELECT 1 AS ok');
    return res.rows[0]?.ok === 1;
  }

  private mapUser(row: Record<string, unknown>): UserRecord {
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      passwordHash: String(row.password_hash),
      role: row.role as UserRecord['role'],
      createdAt: new Date(String(row.created_at)).toISOString(),
    };
  }

  private mapMatch(row: Record<string, unknown>): MatchRecord {
    const teamA =
      typeof row.team_a_json === 'string'
        ? (JSON.parse(row.team_a_json) as TeamInfo)
        : (row.team_a_json as TeamInfo);
    const teamB =
      typeof row.team_b_json === 'string'
        ? (JSON.parse(row.team_b_json) as TeamInfo)
        : (row.team_b_json as TeamInfo);
    return {
      id: String(row.id),
      title: String(row.title),
      shortTitle: String(row.short_title),
      venue: String(row.venue),
      format: String(row.format),
      oversLimit: Number(row.overs_limit),
      teamA,
      teamB,
      status: row.status as MatchRecord['status'],
      edition: Number(row.edition),
      currentInnings: Number(row.current_innings) as 1 | 2,
      battingFirst: row.batting_first as 'A' | 'B',
      lastSeq: Number(row.last_seq),
      simulatorRunning: Boolean(row.simulator_running),
      resultText: row.result_text ? String(row.result_text) : null,
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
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
      commentarySource: String(row.commentary_source) === 'llm' ? 'llm' : 'fallback',
      timestamp: new Date(String(row.timestamp)).toISOString(),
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
      createdAt: new Date(String(row.created_at)).toISOString(),
      scoredAt: row.scored_at ? new Date(String(row.scored_at)).toISOString() : null,
    };
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const id = crypto.randomUUID();
    const email = input.email.trim().toLowerCase();
    try {
      const res = await this.pool.query(
        `INSERT INTO users (id, email, name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [id, email, input.name.trim(), input.passwordHash, input.role]
      );
      return this.mapUser(res.rows[0]);
    } catch (err: unknown) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictError('An account with this email already exists.');
      }
      throw err;
    }
  }

  async upsertSeedUser(input: CreateUserInput): Promise<UserRecord> {
    const id = crypto.randomUUID();
    const email = input.email.trim().toLowerCase();
    const res = await this.pool.query(
      `INSERT INTO users (id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         password_hash = EXCLUDED.password_hash,
         role = EXCLUDED.role
       RETURNING *`,
      [id, email, input.name.trim(), input.passwordHash, input.role]
    );
    return this.mapUser(res.rows[0]);
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE email = $1', [
      email.trim().toLowerCase(),
    ]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async ensureDemoMatch(oversLimit: number): Promise<MatchRecord> {
    await this.pool.query(
      `INSERT INTO matches (
        id, title, short_title, venue, format, overs_limit, team_a_json, team_b_json,
        status, edition, current_innings, batting_first, last_seq, simulator_running
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, 'live', 1, 1, 'A', 0, TRUE)
      ON CONFLICT (id) DO NOTHING`,
      [
        'demo',
        'India vs Australia — Live Blitz',
        'IND vs AUS',
        'Wankhede Stadium, Mumbai',
        `T${oversLimit}`,
        oversLimit,
        JSON.stringify(DEMO_TEAM_A),
        JSON.stringify(DEMO_TEAM_B),
      ]
    );
    const match = await this.getMatch('demo');
    if (!match) throw new Error('Failed to seed demo match');
    return match;
  }

  async listMatches(): Promise<MatchRecord[]> {
    const res = await this.pool.query('SELECT * FROM matches ORDER BY created_at ASC');
    return res.rows.map((r) => this.mapMatch(r));
  }

  async getMatch(id: string): Promise<MatchRecord | null> {
    const res = await this.pool.query('SELECT * FROM matches WHERE id = $1', [id]);
    return res.rows[0] ? this.mapMatch(res.rows[0]) : null;
  }

  async updateMatch(id: string, patch: MatchUpdatePatch): Promise<MatchRecord> {
    const current = await this.getMatch(id);
    if (!current) throw new NotFoundError(`Match ${id} not found`);

    const res = await this.pool.query(
      `UPDATE matches SET
        status = $1,
        edition = $2,
        current_innings = $3,
        batting_first = $4,
        simulator_running = $5,
        result_text = $6,
        overs_limit = $7,
        updated_at = NOW()
       WHERE id = $8
       RETURNING *`,
      [
        patch.status ?? current.status,
        patch.edition ?? current.edition,
        patch.currentInnings ?? current.currentInnings,
        patch.battingFirst ?? current.battingFirst,
        patch.simulatorRunning ?? current.simulatorRunning,
        patch.resultText !== undefined ? patch.resultText : current.resultText,
        patch.oversLimit ?? current.oversLimit,
        id,
      ]
    );
    return this.mapMatch(res.rows[0]);
  }

  async appendBall(input: AppendBallInput): Promise<{ ball: BallRecord; match: MatchRecord }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const lockRes = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [
        input.matchId,
      ]);
      if (!lockRes.rows[0]) {
        throw new NotFoundError(`Match ${input.matchId} not found`);
      }

      const nextSeq = Number(lockRes.rows[0].last_seq) + 1;
      const id = crypto.randomUUID();
      const ballRes = await client.query(
        `INSERT INTO balls (
          id, match_id, edition, seq, innings, over_num, ball_in_over,
          batsman, non_striker, bowler, runs, extras, extra_type,
          is_legal, is_wicket, wicket_type, dismissed_batter, fielder,
          total_runs, total_wickets, overs_display, run_rate,
          commentary, commentary_source
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13,
          $14, $15, $16, $17, $18,
          $19, $20, $21, $22,
          $23, $24
        ) RETURNING *`,
        [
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
          input.isLegal,
          input.isWicket,
          input.wicketType,
          input.dismissedBatter,
          input.fielder,
          input.totalRuns,
          input.totalWickets,
          input.oversDisplay,
          input.runRate,
          input.commentary,
          input.commentarySource,
        ]
      );

      const matchRes = await client.query(
        'UPDATE matches SET last_seq = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
        [nextSeq, input.matchId]
      );

      await client.query('COMMIT');
      return {
        ball: this.mapBall(ballRes.rows[0]),
        match: this.mapMatch(matchRes.rows[0]),
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getBallsSince(matchId: string, sinceSeq: number, limit = 2000): Promise<BallRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3',
      [matchId, sinceSeq, limit]
    );
    return res.rows.map((r) => this.mapBall(r));
  }

  async getEditionBalls(matchId: string, edition: number): Promise<BallRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND edition = $2 ORDER BY seq ASC',
      [matchId, edition]
    );
    return res.rows.map((r) => this.mapBall(r));
  }

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'fallback'
  ): Promise<void> {
    await this.pool.query(
      'UPDATE balls SET commentary = $1, commentary_source = $2 WHERE match_id = $3 AND seq = $4',
      [commentary, source, matchId, seq]
    );
  }

  async createPrediction(input: CreatePredictionInput): Promise<PredictionRecord> {
    const id = crypto.randomUUID();
    try {
      const res = await this.pool.query(
        `INSERT INTO predictions (
          id, match_id, edition, user_id, user_name, innings, over_num, bucket
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *`,
        [
          id,
          input.matchId,
          input.edition,
          input.userId,
          input.userName,
          input.innings,
          input.over,
          input.bucket,
        ]
      );
      return this.mapPrediction(res.rows[0]);
    } catch (err: unknown) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictError('You have already submitted a prediction for this over.');
      }
      throw err;
    }
  }

  async getUserPredictions(
    matchId: string,
    edition: number,
    userId: string
  ): Promise<PredictionRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND edition = $2 AND user_id = $3
       ORDER BY innings ASC, over_num ASC`,
      [matchId, edition, userId]
    );
    return res.rows.map((r) => this.mapPrediction(r));
  }

  async scoreOverPredictions(
    matchId: string,
    edition: number,
    innings: 1 | 2,
    over: number,
    actualRuns: number,
    actualBucket: PredictionBucket
  ): Promise<PredictionRecord[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `SELECT * FROM predictions
         WHERE match_id = $1 AND edition = $2 AND innings = $3 AND over_num = $4 AND status = 'pending'
         FOR UPDATE`,
        [matchId, edition, innings, over]
      );
      const scored: PredictionRecord[] = [];
      for (const row of res.rows) {
        const pred = this.mapPrediction(row);
        const pts = scorePredictionBucket(pred.bucket, actualBucket);
        const upd = await client.query(
          `UPDATE predictions SET
             status = 'scored',
             actual_runs = $1,
             actual_bucket = $2,
             points = $3,
             scored_at = NOW()
           WHERE id = $4
           RETURNING *`,
          [actualRuns, actualBucket, pts, pred.id]
        );
        scored.push(this.mapPrediction(upd.rows[0]));
      }
      await client.query('COMMIT');
      return scored;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const res = await this.pool.query(
      `SELECT
         user_id,
         user_name,
         SUM(points)::int AS total_points,
         COUNT(*)::int AS predictions_count,
         SUM(CASE WHEN points = 10 THEN 1 ELSE 0 END)::int AS exact_hits,
         SUM(CASE WHEN points = 3 THEN 1 ELSE 0 END)::int AS close_hits
       FROM predictions
       WHERE match_id = $1
       GROUP BY user_id, user_name
       ORDER BY total_points DESC, exact_hits DESC, predictions_count ASC, user_name ASC
       LIMIT 50`,
      [matchId]
    );
    return res.rows.map((r, idx) => ({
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
    const res = await this.pool.query(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [id, input.matchId, input.userId, input.userName, input.userRole, input.text]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: r.user_role as ChatMessageRecord['userRole'],
      text: String(r.text),
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  async getRecentChat(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM (
         SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2
       ) sub ORDER BY created_at ASC`,
      [matchId, limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: r.user_role as ChatMessageRecord['userRole'],
      text: String(r.text),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async upsertInningsSummary(input: UpsertSummaryInput): Promise<InningsSummaryRecord> {
    const id = crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO innings_summaries (
        id, match_id, edition, innings, batting_team, bowling_team,
        runs, wickets, overs, summary, highlights_json, source
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)
      ON CONFLICT (match_id, edition, innings) DO UPDATE SET
        summary = EXCLUDED.summary,
        highlights_json = EXCLUDED.highlights_json,
        source = EXCLUDED.source
      RETURNING *`,
      [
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
      ]
    );
    const row = res.rows[0];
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
      highlights: (typeof row.highlights_json === 'string'
        ? JSON.parse(row.highlights_json)
        : row.highlights_json) as [string, string, string],
      source: String(row.source) === 'llm' ? 'llm' : 'fallback',
      createdAt: new Date(String(row.created_at)).toISOString(),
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
    await this.pool.query(
      `UPDATE innings_summaries SET summary = $1, highlights_json = $2::jsonb, source = $3
       WHERE match_id = $4 AND edition = $5 AND innings = $6`,
      [summary, JSON.stringify(highlights), source, matchId, edition, innings]
    );
  }

  async getInningsSummaries(matchId: string, edition?: number): Promise<InningsSummaryRecord[]> {
    const res =
      edition !== undefined
        ? await this.pool.query(
            'SELECT * FROM innings_summaries WHERE match_id = $1 AND edition = $2 ORDER BY innings ASC',
            [matchId, edition]
          )
        : await this.pool.query(
            'SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY edition DESC, innings ASC',
            [matchId]
          );

    return res.rows.map((row) => ({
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
      highlights: (typeof row.highlights_json === 'string'
        ? JSON.parse(row.highlights_json)
        : row.highlights_json) as [string, string, string],
      source: String(row.source) === 'llm' ? 'llm' : 'fallback',
      createdAt: new Date(String(row.created_at)).toISOString(),
    }));
  }

  async savePushSubscription(input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    matchId: string;
  }): Promise<void> {
    const id = crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, match_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         match_id = EXCLUDED.match_id`,
      [id, input.endpoint, input.p256dh, input.auth, input.matchId]
    );
  }

  async getPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]> {
    const res = await this.pool.query('SELECT * FROM push_subscriptions WHERE match_id = $1', [
      matchId,
    ]);
    return res.rows.map((r) => ({
      id: String(r.id),
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      matchId: String(r.match_id),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await this.pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  }
}
