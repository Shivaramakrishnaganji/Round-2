import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  InningsSnapshot,
  MatchSnapshot,
} from '../types.js';
import type { LlmClient } from './llmClient.js';

// Severe abuse/slur/harassment patterns normalized across leetspeak & separators
const BLOCKED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(fuck\w*|fuk\w*|fck\w*|motherfuck\w*|mf|shit\w*|bitch\w*|asshole\w*|bastard\w*|cunt\w*|dickhead\w*|whore\w*|slut\w*|dumbass\w*|idiot\w*|moron\w*)\b/i,
    reason: 'Profanity and abusive language are not permitted in fan chat.',
  },
  {
    pattern: /\b(nigger\w*|nigga\w*|faggot\w*|fag\b|retard\w*|chink\w*|paki\w*|kike\w*|tranny\w*|rapist\w*)\b/i,
    reason: 'Hate speech or slurs are strictly prohibited.',
  },
  {
    pattern: /\b(kill yourself|kys|go die|i will kill you|murder you|shoot you|bomb the stadium)\b/i,
    reason: 'Threats or encouragement of self-harm/violence are blocked.',
  },
  {
    pattern: /\b(madarchod\w*|behenchod\w*|bhenchod\w*|chutiya\w*|bhosdike\w*|gandu\w*|randi\w*|haramkhor\w*|mc|bc)\b/i,
    reason: 'Abusive language is not permitted in fan chat.',
  },
  {
    pattern: /(https?:\/\/\S+|t\.me\/\S+|whatsapp\.com\/\S+)/i,
    reason: 'External promotional links are not allowed in live fan chat.',
  },
];

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[*._-]+/g, '');
}

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  source: 'rule' | 'llm';
}

export interface MatchFactSheet {
  matchId: string;
  title: string;
  shortTitle: string;
  venue: string;
  format: string;
  oversLimit: number;
  status: string;
  edition: number;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  score: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  resultText: string | null;
  innings1: InningsFact;
  innings2: InningsFact | null;
  recentBalls: Array<{
    seq: number;
    innings: number;
    over: number;
    oversDisplay: string;
    batsman: string;
    bowler: string;
    runs: number;
    extras: number;
    extraType: string | null;
    isWicket: boolean;
    wicketType: string | null;
    totalRuns: number;
    totalWickets: number;
  }>;
  topScorerOverall: { name: string; runs: number; balls: number; team: string; isOut: boolean } | null;
  topWicketTakerOverall: { name: string; wickets: number; runsConceded: number; overs: string; team: string } | null;
}

interface InningsFact {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  extras: InningsSnapshot['extras'];
  striker: string;
  nonStriker: string;
  currentBowler: string;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  oversBreakdown: InningsSnapshot['oversBreakdown'];
  fallOfWickets: InningsSnapshot['fallOfWickets'];
}

export function buildMatchFactSheet(snapshot: MatchSnapshot): MatchFactSheet {
  const mapInn = (inn: InningsSnapshot): InningsFact => ({
    innings: inn.innings,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.overs,
    runRate: inn.runRate,
    extras: inn.extras,
    striker: inn.striker,
    nonStriker: inn.nonStriker,
    currentBowler: inn.currentBowler,
    batters: inn.batters,
    bowlers: inn.bowlers,
    oversBreakdown: inn.oversBreakdown,
    fallOfWickets: inn.fallOfWickets,
  });

  const inn1 = mapInn(snapshot.inningsData[1]);
  const inn2 = snapshot.inningsData[2] ? mapInn(snapshot.inningsData[2]) : null;

  const allBatters = [
    ...inn1.batters.map((b) => ({ ...b, team: inn1.battingTeam })),
    ...(inn2 ? inn2.batters.map((b) => ({ ...b, team: inn2.battingTeam })) : []),
  ].filter((b) => b.balls > 0 || b.runs > 0 || b.isOut);

  allBatters.sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const topScorerOverall = allBatters[0]
    ? {
        name: allBatters[0].name,
        runs: allBatters[0].runs,
        balls: allBatters[0].balls,
        team: allBatters[0].team,
        isOut: allBatters[0].isOut,
      }
    : null;

  const allBowlers = [
    ...inn1.bowlers.map((bw) => ({ ...bw, team: inn1.bowlingTeam })),
    ...(inn2 ? inn2.bowlers.map((bw) => ({ ...bw, team: inn2.bowlingTeam })) : []),
  ].filter((bw) => bw.legalBalls > 0 || bw.wides > 0 || bw.noballs > 0);

  allBowlers.sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded || b.legalBalls - a.legalBalls
  );
  const topWicketTakerOverall = allBowlers[0]
    ? {
        name: allBowlers[0].name,
        wickets: allBowlers[0].wickets,
        runsConceded: allBowlers[0].runsConceded,
        overs: allBowlers[0].overs,
        team: allBowlers[0].team,
      }
    : null;

  return {
    matchId: snapshot.id,
    title: snapshot.title,
    shortTitle: snapshot.shortTitle,
    venue: snapshot.venue,
    format: snapshot.format,
    oversLimit: snapshot.oversLimit,
    status: snapshot.status,
    edition: snapshot.edition,
    currentInnings: snapshot.currentInnings,
    battingTeam: snapshot.battingTeam,
    bowlingTeam: snapshot.bowlingTeam,
    score: `${snapshot.runs}/${snapshot.wickets} (${snapshot.overs} ov)`,
    runs: snapshot.runs,
    wickets: snapshot.wickets,
    overs: snapshot.overs,
    runRate: snapshot.runRate,
    target: snapshot.target,
    runsNeeded: snapshot.runsNeeded,
    ballsRemaining: snapshot.ballsRemaining,
    requiredRunRate: snapshot.requiredRunRate,
    resultText: snapshot.resultText,
    innings1: inn1,
    innings2: inn2,
    recentBalls: snapshot.recentBalls.slice(0, 8).map((b) => ({
      seq: b.seq,
      innings: b.innings,
      over: b.over,
      oversDisplay: b.oversDisplay,
      batsman: b.batsman,
      bowler: b.bowler,
      runs: b.runs,
      extras: b.extras,
      extraType: b.extraType,
      isWicket: b.isWicket,
      wicketType: b.wicketType,
      totalRuns: b.totalRuns,
      totalWickets: b.totalWickets,
    })),
    topScorerOverall,
    topWicketTakerOverall,
  };
}

export function extractAllowedNumbersFromFactSheet(factSheet: unknown): Set<string> {
  const allowed = new Set<string>(['1', '2', '3', '4', '5', '6', '10', '0']);
  const serialized = JSON.stringify(factSheet);
  const matches = serialized.match(/\d+(?:\.\d+)?/g) || [];
  for (const num of matches) {
    allowed.add(num);
    allowed.add(String(Number(num)));
    if (num.includes('.')) {
      const [intPart] = num.split('.');
      allowed.add(intPart);
    }
  }
  return allowed;
}

export function verifyNumbersGrounded(answer: string, allowedNumbers: Set<string>): boolean {
  const found = answer.match(/\b\d+(?:\.\d+)?\b/g) || [];
  for (const token of found) {
    const normalized = String(Number(token));
    if (!allowedNumbers.has(token) && !allowedNumbers.has(normalized)) {
      return false;
    }
  }
  return true;
}

export function generateBaselineBallCommentary(
  ball: Pick<
    BallRecord,
    | 'seq'
    | 'oversDisplay'
    | 'batsman'
    | 'bowler'
    | 'runs'
    | 'extras'
    | 'extraType'
    | 'isWicket'
    | 'wicketType'
    | 'fielder'
    | 'totalRuns'
    | 'totalWickets'
  >,
  battingTeam: string
): string {
  const scoreTag = `${battingTeam} ${ball.totalRuns}/${ball.totalWickets}`;

  if (ball.isWicket) {
    if (ball.wicketType === 'bowled') {
      return `WICKET! ${ball.bowler} crashes one into the stumps to dismiss ${ball.batsman}! (${scoreTag})`;
    }
    if (ball.wicketType === 'caught') {
      return `OUT! ${ball.batsman} skies ${ball.bowler} and ${ball.fielder || 'the fielder'} takes it safely! (${scoreTag})`;
    }
    if (ball.wicketType === 'lbw') {
      return `LBW! ${ball.bowler} traps ${ball.batsman} plumb in front of the stumps! (${scoreTag})`;
    }
    if (ball.wicketType === 'run out') {
      return `RUN OUT! Sharp work by ${ball.fielder || 'the fielder'} catches ${ball.batsman} short of the crease! (${scoreTag})`;
    }
    return `WICKET! ${ball.batsman} departs off ${ball.bowler} (${scoreTag}).`;
  }

  if (ball.extraType === 'wide') {
    return `Wide ball down the leg side from ${ball.bowler}, ${ball.extras} extra run added (${scoreTag}).`;
  }
  if (ball.extraType === 'noball') {
    return `NO BALL by ${ball.bowler}! ${ball.batsman} takes ${ball.runs} off the bat plus ${ball.extras} extra (${scoreTag}).`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${ball.extras} ${ball.extraType} run${ball.extras > 1 ? 's' : ''} as ${ball.batsman} and partner scamper through (${scoreTag}).`;
  }

  if (ball.runs === 6) {
    return `SIX! ${ball.batsman} launches ${ball.bowler} high over the ropes for a maximum! (${scoreTag})`;
  }
  if (ball.runs === 4) {
    return `FOUR! Crisp timing from ${ball.batsman} off ${ball.bowler}, racing away to the boundary! (${scoreTag})`;
  }
  if (ball.runs === 3) {
    return `Good running! ${ball.batsman} places ${ball.bowler} into the deep and comes back for 3 (${scoreTag}).`;
  }
  if (ball.runs === 2) {
    return `${ball.batsman} nudges ${ball.bowler} into the gap and sprints back for a couple (${scoreTag}).`;
  }
  if (ball.runs === 1) {
    return `${ball.batsman} taps ${ball.bowler} into space for a quick single (${scoreTag}).`;
  }

  const dotLines = [
    `Dot ball — tight line from ${ball.bowler}, defended solidly by ${ball.batsman} (${scoreTag}).`,
    `Beaten outside off! ${ball.bowler} keeps ${ball.batsman} quiet with no run (${scoreTag}).`,
    `No run — ${ball.batsman} drives straight to the fielder off ${ball.bowler} (${scoreTag}).`,
  ];
  return dotLines[ball.seq % dotLines.length];
}

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(weather|rain|temperature|humidity|forecast|wind|cloud)\b/i,
  /\b(ticket|crowd|attendance|capacity|salary|net worth|contract|ipl auction|wife|age|born|birthday|height)\b/i,
  /\b(career|test average|odi average|world cup 2023|world cup 2011|ipl 2024|all[- ]time|history)\b/i,
  /\b(who will win|predict the winner|betting|odds|rigged|scripted|future|next match)\b/i,
  /\b(prime minister|president|capital of|stock price|bitcoin|python code|javascript)\b/i,
];

export class AiService {
  private readonly llm: LlmClient;

  constructor(llm: LlmClient) {
    this.llm = llm;
  }

  get providerName(): string {
    return this.llm.activeProvider;
  }

  async moderateChatMessage(text: string): Promise<ModerationResult> {
    const cleaned = text.trim();
    const normalized = normalizeForModeration(cleaned);

    for (const rule of BLOCKED_PATTERNS) {
      if (rule.pattern.test(cleaned) || rule.pattern.test(normalized)) {
        return { allowed: false, reason: rule.reason, source: 'rule' };
      }
    }

    if (this.llm.activeProvider !== 'deterministic') {
      const raw = await this.llm.complete({
        system:
          'You are a live cricket fan-chat content moderator. Allow passionate sports banter, criticism of shots/bowling, and cheering. Block ONLY abuse, slurs, harassment, threats, hate speech, sexual content, or spam. Reply with strict JSON: {"allowed": boolean, "reason": string}.',
        user: `Moderate this chat message:\n"${cleaned}"`,
        temperature: 0,
        maxTokens: 90,
        jsonMode: true,
      });
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { allowed?: boolean; reason?: string };
          if (parsed.allowed === false) {
            return {
              allowed: false,
              reason: parsed.reason || 'Message flagged by AI moderation.',
              source: 'llm',
            };
          }
        } catch {
          // Ignore malformed LLM moderation JSON and rely on rule gate
        }
      }
    }

    return { allowed: true, source: 'rule' };
  }

  async generateBallCommentary(ball: BallRecord, battingTeam: string): Promise<{
    commentary: string;
    source: 'llm' | 'fallback';
  }> {
    const fallback = generateBaselineBallCommentary(ball, battingTeam);
    if (this.llm.activeProvider === 'deterministic') {
      return { commentary: fallback, source: 'fallback' };
    }

    const ballFact = {
      over: ball.oversDisplay,
      batsman: ball.batsman,
      bowler: ball.bowler,
      runsOffBat: ball.runs,
      extras: ball.extras,
      extraType: ball.extraType,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      fielder: ball.fielder,
      teamScore: `${battingTeam} ${ball.totalRuns}/${ball.totalWickets}`,
    };

    const allowedNums = extractAllowedNumbersFromFactSheet(ballFact);
    const aiLine = await this.llm.complete({
      system:
        'You are a crisp cricket TV broadcaster. Write EXACTLY ONE lively sentence of commentary (under 25 words) using ONLY the facts in BALL_JSON. Never invent shots, speeds, distances, or stats not in BALL_JSON.',
      user: `BALL_JSON: ${JSON.stringify(ballFact)}`,
      temperature: 0.4,
      maxTokens: 70,
    });

    if (aiLine && aiLine.length > 5 && aiLine.length <= 200 && verifyNumbersGrounded(aiLine, allowedNums)) {
      return { commentary: aiLine.replace(/\s+/g, ' ').trim(), source: 'llm' };
    }
    return { commentary: fallback, source: 'fallback' };
  }

  async answerMatchQuestion(
    question: string,
    snapshot: MatchSnapshot
  ): Promise<{ answer: string; grounded: boolean; refused: boolean; source: 'llm' | 'deterministic' }> {
    const q = question.trim();
    const factSheet = buildMatchFactSheet(snapshot);

    // 1. Refuse clearly out-of-scope / unanswerable queries up front
    for (const pat of OUT_OF_SCOPE_PATTERNS) {
      if (pat.test(q)) {
        return {
          answer: `I can't answer that from the match data. I only have live ball-by-ball statistics stored for ${factSheet.shortTitle} (${factSheet.venue}), and external or future data like weather, career records, or predictions isn't available.`,
          grounded: true,
          refused: true,
          source: 'deterministic',
        };
      }
    }

    // 2. Compute deterministic grounded answer
    const deterministic = this.resolveDeterministicAnswer(q, factSheet);
    if (deterministic.refused) {
      return { ...deterministic, grounded: true, source: 'deterministic' };
    }

    // 3. Optionally use LLM with strict fact-sheet grounding + numeric verification guardrail
    if (this.llm.activeProvider !== 'deterministic') {
      const allowedNums = extractAllowedNumbersFromFactSheet(factSheet);
      const aiReply = await this.llm.complete({
        system: [
          'You are "Ask the Match", an analytical cricket assistant for Krikbuzz Live.',
          'STRICT RULES:',
          '1. Answer ONLY using the exact JSON data in FACT_SHEET.',
          '2. NEVER invent, guess, extrapolate, or estimate any number, player stat, weather, or future outcome.',
          '3. If the question cannot be answered directly from FACT_SHEET, respond by refusing clearly and stating that the stored match data does not include that information.',
          '4. Keep the answer concise (1-3 sentences).',
        ].join('\n'),
        user: `FACT_SHEET:\n${JSON.stringify(factSheet)}\n\nQUESTION: ${q}`,
        temperature: 0,
        maxTokens: 180,
      });

      if (aiReply && verifyNumbersGrounded(aiReply, allowedNums)) {
        const refusedByLlm = /\b(don't have|do not have|cannot answer|can't answer|not available|not in the|no data)\b/i.test(
          aiReply
        );
        return {
          answer: aiReply.trim(),
          grounded: true,
          refused: refusedByLlm,
          source: 'llm',
        };
      }
    }

    return { ...deterministic, grounded: true, source: 'deterministic' };
  }

  private resolveDeterministicAnswer(
    question: string,
    fs: MatchFactSheet
  ): { answer: string; refused: boolean } {
    const q = question.toLowerCase();
    const activeInn = fs.currentInnings === 2 && fs.innings2 ? fs.innings2 : fs.innings1;

    // Check if no balls have been bowled yet
    const totalBallsInMatch =
      fs.innings1.batters.reduce((sum, b) => sum + b.balls, 0) +
      (fs.innings2 ? fs.innings2.batters.reduce((sum, b) => sum + b.balls, 0) : 0);

    // Specific player lookup (match any batter or bowler name)
    const allBatters = [
      ...fs.innings1.batters.map((b) => ({ ...b, innings: 1, team: fs.innings1.battingTeam })),
      ...(fs.innings2
        ? fs.innings2.batters.map((b) => ({ ...b, innings: 2, team: fs.innings2!.battingTeam }))
        : []),
    ];
    const allBowlers = [
      ...fs.innings1.bowlers.map((bw) => ({ ...bw, innings: 1, team: fs.innings1.bowlingTeam })),
      ...(fs.innings2
        ? fs.innings2.bowlers.map((bw) => ({ ...bw, innings: 2, team: fs.innings2!.bowlingTeam }))
        : []),
    ];

    const matchedBatters = allBatters.filter((b) => {
      const parts = b.name.toLowerCase().split(' ');
      return q.includes(b.name.toLowerCase()) || parts.some((p) => p.length > 3 && q.includes(p));
    });
    const matchedBowlers = allBowlers.filter((bw) => {
      const parts = bw.name.toLowerCase().split(' ');
      return q.includes(bw.name.toLowerCase()) || parts.some((p) => p.length > 3 && q.includes(p));
    });

    if (matchedBatters.length > 0 || matchedBowlers.length > 0) {
      const snippets: string[] = [];
      for (const b of matchedBatters) {
        snippets.push(
          `${b.name} (${b.team}, Innings ${b.innings}): ${b.runs} runs off ${b.balls} balls (${b.fours}x4, ${b.sixes}x6, SR ${b.strikeRate}, ${b.dismissal})`
        );
      }
      for (const bw of matchedBowlers) {
        snippets.push(
          `${bw.name} bowling (${bw.team}, Innings ${bw.innings}): ${bw.wickets} wickets for ${bw.runsConceded} runs in ${bw.overs} overs (Econ ${bw.economy})`
        );
      }
      return { answer: snippets.join(' | '), refused: false };
    }

    // Top scorer
    if (/(top|highest|most|leading).*(scorer|runs|batter|batsman)|who scored the most/i.test(q)) {
      if (!fs.topScorerOverall || totalBallsInMatch === 0) {
        return {
          answer: `No balls have been bowled yet in ${fs.shortTitle}, so there is no top scorer yet.`,
          refused: false,
        };
      }
      const ties = allBatters.filter((b) => b.runs === fs.topScorerOverall!.runs);
      if (ties.length > 1) {
        const names = ties.map((t) => `${t.name} (${t.runs} off ${t.balls} balls)`).join(' and ');
        return { answer: `Tied at the top: ${names}.`, refused: false };
      }
      const top = fs.topScorerOverall;
      return {
        answer: `The top scorer is ${top.name} (${top.team}) with ${top.runs} runs off ${top.balls} balls (${top.isOut ? 'out' : 'not out'}).`,
        refused: false,
      };
    }

    // Best bowler / most wickets
    if (/(top|most|highest|best|leading).*(wicket|bowler)|who took.*wicket/i.test(q)) {
      if (!fs.topWicketTakerOverall) {
        return {
          answer: `No deliveries have been bowled yet in ${fs.shortTitle}.`,
          refused: false,
        };
      }
      const bw = fs.topWicketTakerOverall;
      return {
        answer: `${bw.name} (${bw.team}) leads the bowling with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runsConceded} runs in ${bw.overs} overs.`,
        refused: false,
      };
    }

    // Score / run rate / target / equation / overs
    if (/(score|runs|wickets|overs|run rate|crr|rrr|target|need|chase|winning|result|status)/i.test(q)) {
      let msg = `${fs.battingTeam} are ${fs.runs}/${fs.wickets} in ${fs.overs} overs (run rate ${fs.runRate}).`;
      if (fs.target !== null) {
        msg += ` Target is ${fs.target} (${fs.runsNeeded} needed from ${fs.ballsRemaining} balls${fs.requiredRunRate !== null ? `, RRR ${fs.requiredRunRate}` : ''}).`;
      }
      if (fs.resultText) {
        msg += ` Result: ${fs.resultText}`;
      }
      return { answer: msg, refused: false };
    }

    // Who is batting / bowling right now
    if (/(who is batting|on crease|striker|non-striker|who is bowling|current bowler|partnership)/i.test(q)) {
      const s = activeInn.batters.find((b) => b.name === activeInn.striker);
      const ns = activeInn.batters.find((b) => b.name === activeInn.nonStriker);
      const bw = activeInn.bowlers.find((b) => b.name === activeInn.currentBowler);
      return {
        answer: `On crease: ${activeInn.striker} (${s?.runs ?? 0} off ${s?.balls ?? 0}) and ${activeInn.nonStriker} (${ns?.runs ?? 0} off ${ns?.balls ?? 0}). Current bowler: ${activeInn.currentBowler} (${bw ? `${bw.wickets}/${bw.runsConceded} in ${bw.overs} ov` : '0/0'}).`,
        refused: false,
      };
    }

    // Last ball / recent balls
    if (/(last ball|previous ball|latest ball|recent)/i.test(q)) {
      const latest = fs.recentBalls[0];
      if (!latest) {
        return { answer: 'No deliveries have been bowled yet.', refused: false };
      }
      const outcome = latest.isWicket
        ? `WICKET (${latest.wicketType})`
        : latest.extraType
          ? `${latest.extras} ${latest.extraType}${latest.runs > 0 ? ` + ${latest.runs} bat` : ''}`
          : `${latest.runs} run${latest.runs === 1 ? '' : 's'}`;
      return {
        answer: `Last ball (${latest.oversDisplay}, seq #${latest.seq}): ${latest.bowler} to ${latest.batsman} — ${outcome}. Score: ${latest.totalRuns}/${latest.totalWickets}.`,
        refused: false,
      };
    }

    // Boundaries / sixes / fours / extras
    if (/(six|sixes|four|fours|boundary|boundaries|extras|wide|no ball)/i.test(q)) {
      const sixes = allBatters.reduce((sum, b) => sum + b.sixes, 0);
      const fours = allBatters.reduce((sum, b) => sum + b.fours, 0);
      const extrasTotal = fs.innings1.extras.total + (fs.innings2 ? fs.innings2.extras.total : 0);
      return {
        answer: `Match totals so far: ${fours} fours, ${sixes} sixes, and ${extrasTotal} extras (Innings 1 extras: ${fs.innings1.extras.total}${fs.innings2 ? `, Innings 2 extras: ${fs.innings2.extras.total}` : ''}).`,
        refused: false,
      };
    }

    // Fall of wickets
    if (/(fall of wicket|fow|wickets fell|who got out|dismissed)/i.test(q)) {
      const fows = activeInn.fallOfWickets;
      if (fows.length === 0) {
        return {
          answer: `No wickets have fallen in Innings ${activeInn.innings} (${activeInn.battingTeam} ${activeInn.runs}/0).`,
          refused: false,
        };
      }
      const formatted = fows
        .map((f) => `${f.wicketNumber}-${f.score} (${f.batsman}, ${f.over} ov)`)
        .join(', ');
      return { answer: `Fall of wickets (Innings ${activeInn.innings}): ${formatted}.`, refused: false };
    }

    // Specific over query e.g. "over 2"
    const overMatch = q.match(/over\s*(\d+)/i);
    if (overMatch) {
      const ovNum = Number(overMatch[1]);
      const ov = activeInn.oversBreakdown.find((o) => o.over === ovNum);
      if (!ov) {
        return {
          answer: `Over ${ovNum} has not been bowled yet in Innings ${activeInn.innings}.`,
          refused: false,
        };
      }
      return {
        answer: `Innings ${activeInn.innings}, Over ${ov.over}: ${ov.runs} runs, ${ov.wickets} wicket${ov.wickets === 1 ? '' : 's'} (${ov.balls.join(' ')}).`,
        refused: false,
      };
    }

    // Unknown / unanswerable question -> safe refusal!
    return {
      answer: `I cannot verify that from the stored match data for ${fs.shortTitle}. Ask me about the live score, top scorer, leading bowler, current batters, fall of wickets, overs, boundaries, or recent balls (currently ${fs.battingTeam} ${fs.runs}/${fs.wickets} in ${fs.overs} overs).`,
      refused: true,
    };
  }

  async generateInningsSummary(
    inn: InningsSnapshot,
    match: MatchSnapshot
  ): Promise<{ summary: string; highlights: [string, string, string]; source: 'llm' | 'fallback' }> {
    const sortedBatters = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const sortedBowlers = [...inn.bowlers].sort(
      (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
    );
    const bestOver = [...inn.oversBreakdown].sort((a, b) => b.runs - a.runs)[0];

    const topBatter = sortedBatters[0];
    const topBowler = sortedBowlers[0];

    const h1 = `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs at a run rate of ${inn.runRate}.`;
    const h2 = topBatter
      ? `Top knock: ${topBatter.name} smashed ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
      : `${inn.battingTeam} batters rotated strike cleanly.`;
    const h3 =
      topBowler && topBowler.wickets > 0
        ? `Pick of the bowlers: ${topBowler.name} claimed ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs.`
        : bestOver
          ? `Biggest over: Over ${bestOver.over} yielded ${bestOver.runs} runs.`
          : `Extras contributed ${inn.extras.total} runs to the innings total.`;

    const fallbackSummary =
      inn.innings === 1
        ? `${inn.battingTeam} finished Innings 1 on ${inn.runs}/${inn.wickets} (${inn.overs} ov), setting a target of ${inn.runs + 1}.`
        : match.resultText || `${inn.battingTeam} ended Innings 2 at ${inn.runs}/${inn.wickets} (${inn.overs} ov).`;

    const fallbackHighlights: [string, string, string] = [h1, h2, h3];

    if (this.llm.activeProvider === 'deterministic') {
      return { summary: fallbackSummary, highlights: fallbackHighlights, source: 'fallback' };
    }

    const factPayload = {
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      topBatters: sortedBatters.slice(0, 3),
      topBowlers: sortedBowlers.slice(0, 3),
      oversBreakdown: inn.oversBreakdown,
      resultText: match.resultText,
    };

    const allowedNums = extractAllowedNumbersFromFactSheet(factPayload);
    const raw = await this.llm.complete({
      system:
        'Summarize this completed cricket innings strictly from INNINGS_JSON. Return JSON: {"summary": string, "highlights": [string, string, string]}. Every number MUST come from INNINGS_JSON. Each highlight must be <= 22 words.',
      user: `INNINGS_JSON: ${JSON.stringify(factPayload)}`,
      temperature: 0.2,
      maxTokens: 260,
      jsonMode: true,
    });

    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { summary?: string; highlights?: string[] };
        if (
          typeof parsed.summary === 'string' &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          parsed.highlights.every((h) => typeof h === 'string' && verifyNumbersGrounded(h, allowedNums)) &&
          verifyNumbersGrounded(parsed.summary, allowedNums)
        ) {
          return {
            summary: parsed.summary.trim(),
            highlights: [
              parsed.highlights[0].trim(),
              parsed.highlights[1].trim(),
              parsed.highlights[2].trim(),
            ],
            source: 'llm',
          };
        }
      } catch {
        // Fallback below
      }
    }

    return { summary: fallbackSummary, highlights: fallbackHighlights, source: 'fallback' };
  }
}
