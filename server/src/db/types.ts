import type {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchStatus,
  PredictionBucket,
  PredictionRecord,
  PushSubscriptionRecord,
  UserRecord,
  UserRole,
} from '../types.js';

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface CreateUserInput {
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
}

export interface AppendBallInput {
  matchId: string;
  edition: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  batsman: string;
  nonStriker: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: BallRecord['extraType'];
  isLegal: boolean;
  isWicket: boolean;
  wicketType: BallRecord['wicketType'];
  dismissedBatter: string | null;
  fielder: string | null;
  totalRuns: number;
  totalWickets: number;
  oversDisplay: string;
  runRate: number;
  commentary: string;
  commentarySource: 'fallback' | 'llm';
}

export interface MatchUpdatePatch {
  status?: MatchStatus;
  edition?: number;
  currentInnings?: 1 | 2;
  battingFirst?: 'A' | 'B';
  simulatorRunning?: boolean;
  resultText?: string | null;
  oversLimit?: number;
}

export interface CreatePredictionInput {
  matchId: string;
  edition: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface CreateChatInput {
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
}

export interface UpsertSummaryInput {
  matchId: string;
  edition: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  summary: string;
  highlights: [string, string, string];
  source: 'fallback' | 'llm';
}

export interface DataStore {
  readonly kind: 'sqlite' | 'postgres';
  init(): Promise<void>;
  close(): Promise<void>;
  ping(): Promise<boolean>;

  createUser(input: CreateUserInput): Promise<UserRecord>;
  upsertSeedUser(input: CreateUserInput): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;

  ensureDemoMatch(oversLimit: number): Promise<MatchRecord>;
  listMatches(): Promise<MatchRecord[]>;
  getMatch(id: string): Promise<MatchRecord | null>;
  updateMatch(id: string, patch: MatchUpdatePatch): Promise<MatchRecord>;

  appendBall(input: AppendBallInput): Promise<{ ball: BallRecord; match: MatchRecord }>;
  getBallsSince(matchId: string, sinceSeq: number, limit?: number): Promise<BallRecord[]>;
  getEditionBalls(matchId: string, edition: number): Promise<BallRecord[]>;
  updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'fallback'
  ): Promise<void>;

  createPrediction(input: CreatePredictionInput): Promise<PredictionRecord>;
  getUserPredictions(matchId: string, edition: number, userId: string): Promise<PredictionRecord[]>;
  scoreOverPredictions(
    matchId: string,
    edition: number,
    innings: 1 | 2,
    over: number,
    actualRuns: number,
    actualBucket: PredictionBucket
  ): Promise<PredictionRecord[]>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;

  createChatMessage(input: CreateChatInput): Promise<ChatMessageRecord>;
  getRecentChat(matchId: string, limit?: number): Promise<ChatMessageRecord[]>;

  upsertInningsSummary(input: UpsertSummaryInput): Promise<InningsSummaryRecord>;
  updateInningsSummaryAI(
    matchId: string,
    edition: number,
    innings: 1 | 2,
    summary: string,
    highlights: [string, string, string],
    source: 'llm' | 'fallback'
  ): Promise<void>;
  getInningsSummaries(matchId: string, edition?: number): Promise<InningsSummaryRecord[]>;

  savePushSubscription(input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    matchId: string;
  }): Promise<void>;
  getPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]>;
  deletePushSubscription(endpoint: string): Promise<void>;
}
