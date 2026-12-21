import { describe, expect, it } from 'vitest';
import {
  bucketForRuns,
  computeInningsSnapshot,
  computeRunRate,
  DEMO_TEAM_A,
  DEMO_TEAM_B,
  formatOvers,
  scorePredictionBucket,
} from '../../server/src/cricket/engine.js';
import {
  extractAllowedNumbersFromFactSheet,
  generateBaselineBallCommentary,
  verifyNumbersGrounded,
} from '../../server/src/services/aiService.js';
import type { BallRecord, MatchRecord } from '../../server/src/types.js';

function makeMatch(): MatchRecord {
  const now = new Date().toISOString();
  return {
    id: 'demo',
    title: 'India vs Australia',
    shortTitle: 'IND vs AUS',
    venue: 'Wankhede',
    format: 'T6',
    oversLimit: 6,
    teamA: DEMO_TEAM_A,
    teamB: DEMO_TEAM_B,
    status: 'live',
    edition: 1,
    currentInnings: 1,
    battingFirst: 'A',
    lastSeq: 0,
    simulatorRunning: false,
    resultText: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeBall(seq: number, partial: Partial<BallRecord>): BallRecord {
  return {
    id: `b-${seq}`,
    matchId: 'demo',
    edition: 1,
    seq,
    innings: 1,
    over: 1,
    ballInOver: seq,
    batsman: 'Rohit Sharma',
    nonStriker: 'Shubman Gill',
    bowler: 'Mitchell Starc',
    runs: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    fielder: null,
    totalRuns: 0,
    totalWickets: 0,
    oversDisplay: '0.1',
    runRate: 0,
    commentary: '',
    commentarySource: 'fallback',
    timestamp: new Date().toISOString(),
    ...partial,
  };
}

describe('Cricket scoring & prediction engine', () => {
  it('formats overs using legal deliveries only and computes exact run rate', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(13)).toBe('2.1');
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(24, 12)).toBe(12);
    expect(computeRunRate(10, 4)).toBe(15);
  });

  it('buckets over totals and scores exact (10), adjacent (3), and miss (0)', () => {
    expect(bucketForRuns(0)).toBe('0-5');
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(10)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
    expect(bucketForRuns(24)).toBe('11+');

    expect(scorePredictionBucket('0-5', '0-5')).toBe(10);
    expect(scorePredictionBucket('0-5', '6-10')).toBe(3);
    expect(scorePredictionBucket('0-5', '11+')).toBe(0);
    expect(scorePredictionBucket('6-10', '0-5')).toBe(3);
    expect(scorePredictionBucket('6-10', '11+')).toBe(3);
    expect(scorePredictionBucket('11+', '6-10')).toBe(3);
    expect(scorePredictionBucket('11+', '0-5')).toBe(0);
  });

  it('tracks extras, legal ball counts, wickets, and startedOver accurately', () => {
    const match = makeMatch();
    const balls: BallRecord[] = [
      makeBall(1, { runs: 4, isLegal: true, totalRuns: 4, oversDisplay: '0.1' }),
      makeBall(2, {
        runs: 0,
        extras: 1,
        extraType: 'wide',
        isLegal: false,
        totalRuns: 5,
        oversDisplay: '0.1',
      }),
      makeBall(3, {
        runs: 6,
        extras: 1,
        extraType: 'noball',
        isLegal: false,
        totalRuns: 12,
        oversDisplay: '0.1',
      }),
      makeBall(4, {
        runs: 0,
        isLegal: true,
        isWicket: true,
        wicketType: 'bowled',
        dismissedBatter: 'Rohit Sharma',
        totalRuns: 12,
        totalWickets: 1,
        oversDisplay: '0.2',
      }),
    ];

    const inn = computeInningsSnapshot(match, 1, balls, null);
    expect(inn.runs).toBe(12);
    expect(inn.wickets).toBe(1);
    expect(inn.legalBalls).toBe(2);
    expect(inn.overs).toBe('0.2');
    expect(inn.startedOver).toBe(1);
    expect(inn.completedOvers).toBe(0);
    expect(inn.extras.wides).toBe(1);
    expect(inn.extras.noballs).toBe(1);
    expect(inn.extras.total).toBe(2);
    expect(inn.runRate).toBe(36);
    expect(inn.batters.find((b) => b.name === 'Rohit Sharma')?.runs).toBe(10);
    expect(inn.batters.find((b) => b.name === 'Rohit Sharma')?.balls).toBe(3); // 4, nb+6, bowled (wide excluded)
    expect(inn.bowlers[0]?.wickets).toBe(1);
  });

  it('verifies AI commentary and numeric factuality guardrails', () => {
    const ball = makeBall(5, {
      batsman: 'Virat Kohli',
      bowler: 'Pat Cummins',
      runs: 6,
      totalRuns: 45,
      totalWickets: 2,
      oversDisplay: '3.4',
    });
    const line = generateBaselineBallCommentary(ball, 'IND');
    expect(line).toContain('Virat Kohli');
    expect(line).toContain('Pat Cummins');
    expect(line).toContain('45/2');

    const allowed = extractAllowedNumbersFromFactSheet({
      runs: 45,
      wickets: 2,
      overs: '3.4',
      topScorer: { name: 'Virat Kohli', runs: 28, balls: 14 },
    });
    expect(verifyNumbersGrounded('Virat Kohli leads with 28 runs off 14 balls.', allowed)).toBe(true);
    expect(verifyNumbersGrounded('Virat Kohli scored 99 runs in 2023.', allowed)).toBe(false);
  });
});
