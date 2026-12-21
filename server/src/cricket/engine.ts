import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  ExtraType,
  FallOfWicket,
  InningsSnapshot,
  InningsSummaryRecord,
  MatchRecord,
  MatchSnapshot,
  OverSummary,
  PredictionBucket,
  TeamInfo,
  WicketType,
} from '../types.js';

export const DEMO_TEAM_A: TeamInfo = {
  name: 'India',
  shortName: 'IND',
  color: '#2563eb',
  players: [
    'Rohit Sharma',
    'Shubman Gill',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Rishabh Pant',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Jasprit Bumrah',
    'Arshdeep Singh',
  ],
  bowlers: [
    'Jasprit Bumrah',
    'Arshdeep Singh',
    'Hardik Pandya',
    'Kuldeep Yadav',
    'Ravindra Jadeja',
    'Axar Patel',
  ],
};

export const DEMO_TEAM_B: TeamInfo = {
  name: 'Australia',
  shortName: 'AUS',
  color: '#eab308',
  players: [
    'Travis Head',
    'Mitchell Marsh',
    'Steve Smith',
    'Glenn Maxwell',
    'Marcus Stoinis',
    'Josh Inglis',
    'Tim David',
    'Pat Cummins',
    'Mitchell Starc',
    'Adam Zampa',
    'Josh Hazlewood',
  ],
  bowlers: [
    'Mitchell Starc',
    'Pat Cummins',
    'Josh Hazlewood',
    'Adam Zampa',
    'Glenn Maxwell',
    'Marcus Stoinis',
  ],
};

export const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePredictionBucket(predicted: PredictionBucket, actual: PredictionBucket): number {
  const idxPred = BUCKETS.indexOf(predicted);
  const idxActual = BUCKETS.indexOf(actual);
  const diff = Math.abs(idxPred - idxActual);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function getInningsTeams(match: MatchRecord, innings: 1 | 2): { batting: TeamInfo; bowling: TeamInfo } {
  const firstBatting = match.battingFirst === 'A' ? match.teamA : match.teamB;
  const firstBowling = match.battingFirst === 'A' ? match.teamB : match.teamA;
  return innings === 1
    ? { batting: firstBatting, bowling: firstBowling }
    : { batting: firstBowling, bowling: firstBatting };
}

export function computeInningsSnapshot(
  match: MatchRecord,
  innings: 1 | 2,
  allEditionBalls: BallRecord[],
  target: number | null
): InningsSnapshot {
  const { batting, bowling } = getInningsTeams(match, innings);
  const balls = allEditionBalls
    .filter((b) => b.innings === innings)
    .sort((a, b) => a.seq - b.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let wides = 0;
  let noballs = 0;
  let byes = 0;
  let legByes = 0;

  const batterMap = new Map<string, BatterStats>();
  const batterOrder: string[] = [];
  const ensureBatter = (name: string): BatterStats => {
    let b = batterMap.get(name);
    if (!b) {
      b = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
        onCrease: false,
      };
      batterMap.set(name, b);
      batterOrder.push(name);
    }
    return b;
  };

  const bowlerMap = new Map<string, BowlerStats>();
  const bowlerOrder: string[] = [];
  const ensureBowler = (name: string): BowlerStats => {
    let bw = bowlerMap.get(name);
    if (!bw) {
      bw = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noballs: 0,
        dots: 0,
        economy: 0,
      };
      bowlerMap.set(name, bw);
      bowlerOrder.push(name);
    }
    return bw;
  };

  const overMap = new Map<number, OverSummary>();
  const fallOfWickets: FallOfWicket[] = [];

  for (const b of balls) {
    runs += b.runs + b.extras;
    if (b.isLegal) legalBalls += 1;

    if (b.extraType === 'wide') wides += b.extras;
    else if (b.extraType === 'noball') noballs += b.extras;
    else if (b.extraType === 'bye') byes += b.extras;
    else if (b.extraType === 'legbye') legByes += b.extras;

    const strikerStat = ensureBatter(b.batsman);
    ensureBatter(b.nonStriker);

    if (b.extraType !== 'wide') {
      strikerStat.balls += 1;
    }
    if (b.extraType === null || b.extraType === 'noball') {
      strikerStat.runs += b.runs;
      if (b.runs === 4) strikerStat.fours += 1;
      if (b.runs === 6) strikerStat.sixes += 1;
    }
    strikerStat.strikeRate =
      strikerStat.balls > 0 ? Number(((strikerStat.runs * 100) / strikerStat.balls).toFixed(1)) : 0;

    const bowlerStat = ensureBowler(b.bowler);
    if (b.isLegal) bowlerStat.legalBalls += 1;
    if (b.extraType === 'wide') bowlerStat.wides += 1;
    if (b.extraType === 'noball') bowlerStat.noballs += 1;
    if (b.extraType === null || b.extraType === 'noball' || b.extraType === 'wide') {
      bowlerStat.runsConceded += b.runs + (b.extraType === 'wide' || b.extraType === 'noball' ? b.extras : 0);
    }
    if (b.isLegal && b.runs === 0 && b.extras === 0 && !b.isWicket) {
      bowlerStat.dots += 1;
    }

    if (b.isWicket) {
      wickets += 1;
      const outName = b.dismissedBatter || b.batsman;
      const outStat = ensureBatter(outName);
      outStat.isOut = true;
      if (b.wicketType === 'caught') {
        outStat.dismissal = `c ${b.fielder || 'sub'} b ${b.bowler}`;
      } else if (b.wicketType === 'bowled') {
        outStat.dismissal = `b ${b.bowler}`;
      } else if (b.wicketType === 'lbw') {
        outStat.dismissal = `lbw b ${b.bowler}`;
      } else if (b.wicketType === 'stumped') {
        outStat.dismissal = `st ${b.fielder || 'wk'} b ${b.bowler}`;
      } else if (b.wicketType === 'run out') {
        outStat.dismissal = `run out (${b.fielder || 'sub'})`;
      } else {
        outStat.dismissal = `out b ${b.bowler}`;
      }
      if (b.wicketType !== 'run out') {
        bowlerStat.wickets += 1;
      }
      fallOfWickets.push({
        wicketNumber: wickets,
        score: runs,
        over: formatOvers(legalBalls),
        batsman: outName,
        bowler: b.bowler,
        wicketType: b.wicketType || 'out',
      });
    }

    bowlerStat.overs = formatOvers(bowlerStat.legalBalls);
    bowlerStat.economy =
      bowlerStat.legalBalls > 0
        ? Number(((bowlerStat.runsConceded * 6) / bowlerStat.legalBalls).toFixed(2))
        : 0;

    let ov = overMap.get(b.over);
    if (!ov) {
      ov = {
        over: b.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        completed: false,
        actualBucket: null,
        balls: [],
      };
      overMap.set(b.over, ov);
    }
    ov.runs += b.runs + b.extras;
    if (b.isWicket) ov.wickets += 1;
    if (b.isLegal) ov.legalBalls += 1;
    ov.balls.push(formatBallChip(b));
    if (ov.legalBalls >= 6) {
      ov.completed = true;
      ov.actualBucket = bucketForRuns(ov.runs);
    }
  }

  // Derive active striker, nonStriker, and currentBowler from the latest ball (or openers)
  let striker = batting.players[0];
  let nonStriker = batting.players[1];
  let currentBowler = bowling.bowlers[0];

  if (balls.length > 0) {
    const nextState = deriveNextCreaseState(match, innings, balls);
    striker = nextState.striker;
    nonStriker = nextState.nonStriker;
    currentBowler = nextState.currentBowler;
  } else {
    ensureBatter(striker);
    ensureBatter(nonStriker);
  }

  const sStat = batterMap.get(striker);
  if (sStat && !sStat.isOut) sStat.onCrease = true;
  const nsStat = batterMap.get(nonStriker);
  if (nsStat && !nsStat.isOut) nsStat.onCrease = true;

  const completedOvers = Math.floor(legalBalls / 6);
  const startedOver = balls.length === 0 ? 0 : Math.max(...balls.map((b) => b.over));
  const chased = target !== null && runs >= target;
  const completed =
    completedOvers >= match.oversLimit || wickets >= 10 || chased;

  const oversBreakdown = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  return {
    innings,
    battingTeam: batting.name,
    battingShortName: batting.shortName,
    bowlingTeam: bowling.name,
    bowlingShortName: bowling.shortName,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    completedOvers,
    startedOver,
    runRate: computeRunRate(runs, legalBalls),
    extras: {
      total: wides + noballs + byes + legByes,
      wides,
      noballs,
      byes,
      legByes,
    },
    striker,
    nonStriker,
    currentBowler,
    batters: batterOrder.map((name) => batterMap.get(name)!),
    bowlers: bowlerOrder.map((name) => bowlerMap.get(name)!),
    oversBreakdown,
    fallOfWickets,
    completed,
  };
}

export function formatBallChip(b: Pick<BallRecord, 'runs' | 'extras' | 'extraType' | 'isWicket'>): string {
  if (b.isWicket) return 'W';
  if (b.extraType === 'wide') return b.extras > 1 ? `${b.extras}Wd` : 'Wd';
  if (b.extraType === 'noball') return b.runs > 0 ? `${b.runs}Nb` : 'Nb';
  if (b.extraType === 'bye') return `${b.extras}B`;
  if (b.extraType === 'legbye') return `${b.extras}Lb`;
  return String(b.runs);
}

export interface NextCreaseState {
  striker: string;
  nonStriker: string;
  currentBowler: string;
  nextOver: number;
  nextBallInOver: number;
  legalBalls: number;
  runs: number;
  wickets: number;
}

export function deriveNextCreaseState(
  match: MatchRecord,
  innings: 1 | 2,
  inningsBalls: BallRecord[]
): NextCreaseState {
  const { batting, bowling } = getInningsTeams(match, innings);
  const sorted = [...inningsBalls].sort((a, b) => a.seq - b.seq);

  let striker = batting.players[0];
  let nonStriker = batting.players[1];
  const dismissed = new Set<string>();
  let legalBalls = 0;
  let runs = 0;
  let wickets = 0;
  let lastBowlerInCompletedOver: string | null = null;
  let activeOverBowler: string | null = null;

  for (const b of sorted) {
    striker = b.batsman;
    nonStriker = b.nonStriker;
    runs += b.runs + b.extras;

    if (b.isWicket) {
      wickets += 1;
      const outName = b.dismissedBatter || b.batsman;
      dismissed.add(outName);
      const nextBatter = batting.players.find(
        (p) => !dismissed.has(p) && p !== striker && p !== nonStriker
      );
      if (nextBatter) {
        if (outName === striker) {
          striker = nextBatter;
        } else {
          nonStriker = nextBatter;
        }
      }
    }

    // Strike rotation on odd runs (for normal/nb/bye/legbye)
    const runningRuns = b.extraType === 'wide' ? Math.max(0, b.extras - 1) : b.extraType === 'bye' || b.extraType === 'legbye' ? b.extras : b.runs;
    if (runningRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    if (b.isLegal) {
      legalBalls += 1;
    }

    activeOverBowler = b.bowler;

    // End of over strike swap
    if (b.isLegal && legalBalls % 6 === 0) {
      [striker, nonStriker] = [nonStriker, striker];
      lastBowlerInCompletedOver = b.bowler;
      activeOverBowler = null;
    }
  }

  const nextOver = Math.floor(legalBalls / 6) + 1;
  const nextBallInOver = (legalBalls % 6) + 1;

  let currentBowler = activeOverBowler || '';
  if (!currentBowler) {
    const candidates = bowling.bowlers.filter((bw) => bw !== lastBowlerInCompletedOver);
    const idx = (nextOver - 1) % candidates.length;
    currentBowler = candidates[idx] || bowling.bowlers[0];
  }

  return {
    striker,
    nonStriker,
    currentBowler,
    nextOver,
    nextBallInOver,
    legalBalls,
    runs,
    wickets,
  };
}

export function computeMatchSnapshot(
  match: MatchRecord,
  editionBalls: BallRecord[],
  summaries: InningsSummaryRecord[]
): MatchSnapshot {
  const inn1 = computeInningsSnapshot(match, 1, editionBalls, null);
  const target = inn1.completed ? inn1.runs + 1 : null;
  const inn2 =
    match.currentInnings === 2 || editionBalls.some((b) => b.innings === 2)
      ? computeInningsSnapshot(match, 2, editionBalls, target)
      : null;

  const activeInn = match.currentInnings === 2 && inn2 ? inn2 : inn1;
  const totalLegalBallsLimit = match.oversLimit * 6;
  const ballsRemaining = Math.max(0, totalLegalBallsLimit - activeInn.legalBalls);
  const runsNeeded = target !== null && match.currentInnings === 2 ? Math.max(0, target - activeInn.runs) : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining > 0 && match.status !== 'completed'
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : null;

  // Determine open prediction over
  let openPrediction: { innings: 1 | 2; over: number } | null = null;
  if (match.status !== 'completed') {
    if (match.currentInnings === 1) {
      if (inn1.completed) {
        openPrediction = { innings: 2, over: 1 };
      } else {
        const nextOv = inn1.startedOver + 1;
        if (nextOv <= match.oversLimit) {
          openPrediction = { innings: 1, over: nextOv };
        } else {
          openPrediction = { innings: 2, over: 1 };
        }
      }
    } else if (inn2 && !inn2.completed) {
      const nextOv = inn2.startedOver + 1;
      if (nextOv <= match.oversLimit) {
        openPrediction = { innings: 2, over: nextOv };
      }
    }
  }

  const currentOver = activeInn.startedOver === 0 ? 1 : activeInn.startedOver;
  const nextOver = Math.min(match.oversLimit, activeInn.startedOver + 1);

  return {
    id: match.id,
    title: match.title,
    shortTitle: match.shortTitle,
    venue: match.venue,
    format: match.format,
    oversLimit: match.oversLimit,
    status: match.status,
    edition: match.edition,
    currentInnings: match.currentInnings,
    currentOver,
    nextOver,
    openPrediction,
    battingTeam: activeInn.battingShortName,
    bowlingTeam: activeInn.bowlingShortName,
    teamA: match.teamA,
    teamB: match.teamB,
    runs: activeInn.runs,
    wickets: activeInn.wickets,
    legalBalls: activeInn.legalBalls,
    overs: activeInn.overs,
    runRate: activeInn.runRate,
    target,
    requiredRunRate,
    runsNeeded,
    ballsRemaining,
    resultText: match.resultText,
    lastSeq: match.lastSeq,
    simulatorRunning: match.simulatorRunning,
    recentBalls: [...editionBalls].sort((a, b) => b.seq - a.seq).slice(0, 12),
    inningsData: {
      1: inn1,
      2: inn2,
    },
    inningsSummaries: summaries.filter((s) => s.edition === match.edition),
    updatedAt: match.updatedAt,
  };
}

export interface GeneratedBallInput {
  runs?: number;
  extras?: number;
  extraType?: ExtraType;
  isWicket?: boolean;
  wicketType?: WicketType;
  fielder?: string | null;
}

export function generateNextDeliveryOutcome(
  match: MatchRecord,
  innings: 1 | 2,
  inningsBalls: BallRecord[],
  target: number | null,
  custom?: GeneratedBallInput
): {
  batsman: string;
  nonStriker: string;
  bowler: string;
  over: number;
  ballInOver: number;
  runs: number;
  extras: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedBatter: string | null;
  fielder: string | null;
  totalRuns: number;
  totalWickets: number;
  oversDisplay: string;
  runRate: number;
} {
  const crease = deriveNextCreaseState(match, innings, inningsBalls);
  const { bowling } = getInningsTeams(match, innings);
  const fielders = bowling.players.filter((p) => p !== crease.currentBowler);
  const randomFielder = fielders[Math.floor(Math.random() * fielders.length)] || bowling.players[0];

  let runs = 0;
  let extras = 0;
  let extraType: ExtraType = null;
  let isLegal = true;
  let isWicket = false;
  let wicketType: WicketType = null;
  let fielder: string | null = null;

  if (custom && (custom.runs !== undefined || custom.isWicket !== undefined || custom.extraType !== undefined)) {
    extraType = custom.extraType ?? null;
    isLegal = extraType !== 'wide' && extraType !== 'noball';
    if (extraType === 'wide') {
      runs = 0;
      extras = Math.max(1, custom.extras ?? 1);
    } else if (extraType === 'noball') {
      runs = Math.max(0, custom.runs ?? 0);
      extras = Math.max(1, custom.extras ?? 1);
    } else if (extraType === 'bye' || extraType === 'legbye') {
      runs = 0;
      extras = Math.max(1, custom.extras ?? 1);
    } else {
      runs = Math.max(0, Math.min(6, custom.runs ?? 0));
      extras = 0;
    }
    isWicket = Boolean(custom.isWicket);
    if (isWicket) {
      wicketType = custom.wicketType ?? 'caught';
      fielder = custom.fielder ?? (wicketType === 'caught' || wicketType === 'run out' || wicketType === 'stumped' ? randomFielder : null);
    }
  } else {
    // Realistic aggressive T6 / T20 delivery probabilities
    const r = Math.random();
    const chasingUrgent = target !== null && innings === 2 && target - crease.runs > (match.oversLimit * 6 - crease.legalBalls) * 1.6;

    if (r < 0.03) {
      extraType = 'wide';
      extras = 1;
      isLegal = false;
    } else if (r < 0.045) {
      extraType = 'noball';
      extras = 1;
      runs = Math.random() < 0.4 ? 4 : 1;
      isLegal = false;
    } else if (r < (chasingUrgent ? 0.12 : 0.105)) {
      isWicket = true;
      const wRand = Math.random();
      if (wRand < 0.55) {
        wicketType = 'caught';
        fielder = randomFielder;
      } else if (wRand < 0.78) {
        wicketType = 'bowled';
      } else if (wRand < 0.9) {
        wicketType = 'lbw';
      } else {
        wicketType = 'run out';
        fielder = randomFielder;
      }
    } else if (r < 0.30) {
      runs = 0;
    } else if (r < 0.62) {
      runs = 1;
    } else if (r < 0.75) {
      runs = 2;
    } else if (r < 0.77) {
      runs = 3;
    } else if (r < 0.91) {
      runs = 4;
    } else {
      runs = 6;
    }
  }

  const totalRuns = crease.runs + runs + extras;
  const totalWickets = crease.wickets + (isWicket ? 1 : 0);
  const newLegalBalls = crease.legalBalls + (isLegal ? 1 : 0);
  const oversDisplay = formatOvers(newLegalBalls);
  const runRate = computeRunRate(totalRuns, newLegalBalls);

  return {
    batsman: crease.striker,
    nonStriker: crease.nonStriker,
    bowler: crease.currentBowler,
    over: crease.nextOver,
    ballInOver: crease.nextBallInOver,
    runs,
    extras,
    extraType,
    isLegal,
    isWicket,
    wicketType,
    dismissedBatter: isWicket ? crease.striker : null,
    fielder,
    totalRuns,
    totalWickets,
    oversDisplay,
    runRate,
  };
}
