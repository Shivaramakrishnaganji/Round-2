import type { BallRecord, MatchSnapshot } from '../types';

interface ScoreboardHeroProps {
  match: MatchSnapshot;
  balls: BallRecord[];
  cachedTimestamp: string | null;
}

function ballChipStyle(ball: BallRecord): { label: string; cls: string } {
  if (ball.isWicket) {
    return { label: 'W', cls: 'bg-rose-500 text-white ring-rose-400/50' };
  }
  if (ball.extraType === 'wide') {
    return { label: ball.extras > 1 ? `${ball.extras}Wd` : 'Wd', cls: 'bg-amber-500/20 text-amber-300 ring-amber-500/40' };
  }
  if (ball.extraType === 'noball') {
    return { label: ball.runs > 0 ? `${ball.runs}Nb` : 'Nb', cls: 'bg-amber-500/20 text-amber-300 ring-amber-500/40' };
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return { label: `${ball.extras}${ball.extraType === 'bye' ? 'B' : 'Lb'}`, cls: 'bg-slate-700 text-slate-200 ring-slate-600' };
  }
  if (ball.runs === 6) {
    return { label: '6', cls: 'bg-emerald-500 text-slate-950 font-extrabold ring-emerald-300/60' };
  }
  if (ball.runs === 4) {
    return { label: '4', cls: 'bg-sky-500 text-slate-950 font-extrabold ring-sky-300/60' };
  }
  if (ball.runs === 0) {
    return { label: '•', cls: 'bg-slate-800 text-slate-400 ring-slate-700' };
  }
  return { label: String(ball.runs), cls: 'bg-slate-700/80 text-slate-100 ring-slate-600' };
}

export function ScoreboardHero({ match, balls, cachedTimestamp }: ScoreboardHeroProps) {
  const activeInn = match.currentInnings === 2 && match.inningsData[2] ? match.inningsData[2] : match.inningsData[1];
  const inn1 = match.inningsData[1];
  const strikerStat = activeInn.batters.find((b) => b.name === activeInn.striker);
  const nonStrikerStat = activeInn.batters.find((b) => b.name === activeInn.nonStriker);
  const bowlerStat = activeInn.bowlers.find((b) => b.name === activeInn.currentBowler);
  const recentStrip = balls.slice(0, 10).reverse();

  return (
    <section
      aria-label="Live Match Scoreboard"
      className="rounded-2xl border border-slate-800 bg-gradient-to-br from-[#111827] via-[#0f172a] to-[#0b1322] p-4 shadow-xl sm:p-5"
    >
      {cachedTimestamp && (
        <div
          role="status"
          className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          Offline PWA Mode — displaying cached scorecard from{' '}
          {new Date(cachedTimestamp).toLocaleTimeString()}. Live feed will auto-catch up when online.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-semibold text-slate-200">
            {match.format} · Match #{match.edition}
          </span>
          <span>{match.venue}</span>
        </div>
        <span className="font-medium text-emerald-400">
          Innings {match.currentInnings} of 2 · {match.oversLimit} Overs
        </span>
      </div>

      {/* Main Score Row */}
      <div className="mt-3 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold tracking-wide text-slate-300">
              {activeInn.battingTeam}
            </span>
            <span className="text-xs text-slate-500">vs {activeInn.bowlingTeam}</span>
          </div>

          <div
            aria-live="polite"
            className="mt-1 flex items-baseline gap-3 tabular-nums"
          >
            <span className="text-4xl font-black tracking-tight text-white sm:text-5xl">
              {match.runs}/{match.wickets}
            </span>
            <span className="text-lg font-semibold text-slate-300 sm:text-xl">
              ({match.overs} ov)
            </span>
          </div>

          {match.currentInnings === 2 && match.target !== null && (
            <p className="mt-1.5 text-xs font-medium text-emerald-300 sm:text-sm">
              {match.resultText ? (
                <span className="font-bold text-amber-300">{match.resultText}</span>
              ) : (
                <>
                  Need <span className="font-bold tabular-nums text-white">{match.runsNeeded}</span>{' '}
                  runs from{' '}
                  <span className="font-bold tabular-nums text-white">{match.ballsRemaining}</span>{' '}
                  balls · Target {match.target}
                </>
              )}
            </p>
          )}
          {match.currentInnings === 1 && inn1.legalBalls > 0 && (
            <p className="mt-1.5 text-xs text-slate-400">
              1st Innings in progress · {match.oversLimit * 6 - match.legalBalls} balls left
            </p>
          )}
        </div>

        {/* Run rates & 1st innings summary */}
        <div className="flex flex-wrap items-center gap-2.5">
          {match.currentInnings === 2 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2 text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                {inn1.battingShortName} 1st Inn
              </div>
              <div className="text-sm font-bold tabular-nums text-slate-200">
                {inn1.runs}/{inn1.wickets} ({inn1.overs})
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">CRR</div>
            <div className="text-sm font-bold tabular-nums text-emerald-400">
              {match.runRate.toFixed(2)}
            </div>
          </div>

          {match.requiredRunRate !== null && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">RRR</div>
              <div className="text-sm font-bold tabular-nums text-amber-400">
                {match.requiredRunRate.toFixed(2)}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Crease Batters & Bowler */}
      <div className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-800/80 pt-3 sm:grid-cols-3">
        <div className="flex items-center justify-between rounded-xl bg-slate-900/70 px-3 py-2 ring-1 ring-emerald-500/20">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              Striker *
            </div>
            <div className="text-sm font-semibold text-white">{activeInn.striker}</div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-sm font-bold text-white">
              {strikerStat?.runs ?? 0}
              <span className="ml-1 text-xs font-normal text-slate-400">
                ({strikerStat?.balls ?? 0})
              </span>
            </div>
            <div className="text-[11px] text-slate-400">SR {strikerStat?.strikeRate ?? 0}</div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-slate-900/70 px-3 py-2 ring-1 ring-slate-800">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Non-Striker
            </div>
            <div className="text-sm font-semibold text-slate-200">{activeInn.nonStriker}</div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-sm font-bold text-slate-200">
              {nonStrikerStat?.runs ?? 0}
              <span className="ml-1 text-xs font-normal text-slate-400">
                ({nonStrikerStat?.balls ?? 0})
              </span>
            </div>
            <div className="text-[11px] text-slate-400">SR {nonStrikerStat?.strikeRate ?? 0}</div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-slate-900/70 px-3 py-2 ring-1 ring-slate-800">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-400">
              Bowler
            </div>
            <div className="text-sm font-semibold text-white">{activeInn.currentBowler}</div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-sm font-bold text-white">
              {bowlerStat?.wickets ?? 0}-{bowlerStat?.runsConceded ?? 0}
              <span className="ml-1 text-xs font-normal text-slate-400">
                ({bowlerStat?.overs ?? '0.0'})
              </span>
            </div>
            <div className="text-[11px] text-slate-400">Econ {bowlerStat?.economy ?? 0}</div>
          </div>
        </div>
      </div>

      {/* Recent Balls Ribbon */}
      <div className="mt-3 flex items-center gap-2 overflow-x-auto pt-1">
        <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Recent:
        </span>
        {recentStrip.length === 0 ? (
          <span className="text-xs text-slate-500">Waiting for first delivery...</span>
        ) : (
          <div className="flex items-center gap-1.5">
            {recentStrip.map((b) => {
              const chip = ballChipStyle(b);
              return (
                <span
                  key={b.seq}
                  title={`Over ${b.oversDisplay}: ${b.bowler} to ${b.batsman}`}
                  className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-2 text-xs font-bold tabular-nums ring-1 ${chip.cls}`}
                >
                  {chip.label}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
