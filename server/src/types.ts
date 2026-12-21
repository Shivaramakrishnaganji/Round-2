export type UserRole = 'fan' | 'admin';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface TeamInfo {
  name: string;
  shortName: string;
  color: string;
  players: string[];
  bowlers: string[];
}

export type MatchStatus = 'live' | 'innings_break' | 'completed';

export interface MatchRecord {
  id: string;
  title: string;
  shortTitle: string;
  venue: string;
  format: string;
  oversLimit: number;
  teamA: TeamInfo;
  teamB: TeamInfo;
  status: MatchStatus;
  edition: number;
  currentInnings: 1 | 2;
  battingFirst: 'A' | 'B';
  lastSeq: number;
  simulatorRunning: boolean;
  resultText: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye' | null;
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped' | null;

export interface BallRecord {
  id: string;
  matchId: string;
  edition: number;
  seq: number;
  innings: 1 | 2;
  over: number; // 1-indexed over number (balls 0.1..0.6 belong to over 1)
  ballInOver: number; // 1..6 for legal balls, or current legal count+1 for extras
  batsman: string;
  nonStriker: string;
  bowler: string;
  runs: number; // runs scored off bat (or bye/legbye runs in extras)
  extras: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedBatter: string | null;
  fielder: string | null;
  totalRuns: number; // cumulative innings runs after this ball
  totalWickets: number; // cumulative innings wickets after this ball
  oversDisplay: string; // e.g., "2.4"
  runRate: number;
  commentary: string;
  commentarySource: 'fallback' | 'llm';
  timestamp: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: string;
  matchId: string;
  edition: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: 'pending' | 'scored';
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  closeHits: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  id: string;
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
  createdAt: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string;
  onCrease: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noballs: number;
  dots: number;
  economy: number;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  completed: boolean;
  actualBucket: PredictionBucket | null;
  balls: string[];
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  over: string;
  batsman: string;
  bowler: string;
  wicketType: string;
}

export interface InningsSnapshot {
  innings: 1 | 2;
  battingTeam: string;
  battingShortName: string;
  bowlingTeam: string;
  bowlingShortName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  completedOvers: number;
  startedOver: number;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noballs: number;
    byes: number;
    legByes: number;
  };
  striker: string;
  nonStriker: string;
  currentBowler: string;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  oversBreakdown: OverSummary[];
  fallOfWickets: FallOfWicket[];
  completed: boolean;
}

export interface MatchSnapshot {
  id: string;
  title: string;
  shortTitle: string;
  venue: string;
  format: string;
  oversLimit: number;
  status: MatchStatus;
  edition: number;
  currentInnings: 1 | 2;
  currentOver: number;
  nextOver: number;
  openPrediction: { innings: 1 | 2; over: number } | null;
  battingTeam: string;
  bowlingTeam: string;
  teamA: TeamInfo;
  teamB: TeamInfo;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRunRate: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  resultText: string | null;
  lastSeq: number;
  simulatorRunning: boolean;
  recentBalls: BallRecord[];
  inningsData: {
    1: InningsSnapshot;
    2: InningsSnapshot | null;
  };
  inningsSummaries: InningsSummaryRecord[];
  updatedAt: string;
}

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  matchId: string;
  createdAt: string;
}

export type RealtimeEvent =
  | { type: 'ball'; seq: number; matchId: string; ball: BallRecord; match: MatchSnapshot }
  | {
      type: 'commentary_update';
      matchId: string;
      edition: number;
      seq: number;
      commentary: string;
      source: 'llm' | 'fallback';
    }
  | { type: 'chat'; matchId: string; message: ChatMessageRecord }
  | {
      type: 'predictions_scored';
      matchId: string;
      edition: number;
      innings: 1 | 2;
      over: number;
      actualRuns: number;
      actualBucket: PredictionBucket;
      leaderboard: LeaderboardEntry[];
    }
  | { type: 'innings_summary'; matchId: string; summary: InningsSummaryRecord }
  | { type: 'match_state'; matchId: string; match: MatchSnapshot };
