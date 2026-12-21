import { useState } from 'react';
import type { InningsSnapshot, MatchSnapshot } from '../types';

interface ScorecardPanelProps {
  match: MatchSnapshot;
}

function InningsCard({ inn }: { inn: InningsSnapshot }) {
  return (
    <div className="space-y-4">
      {/* Batting Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-3 py-2.5">Batter</th>
              <th className="px-2 py-2.5 text-right">R</th>
              <th className="px-2 py-2.5 text-right">B</th>
              <th className="px-2 py-2.5 text-right">4s</th>
              <th className="px-2 py-2.5 text-right">6s</th>
              <th className="px-3 py-2.5 text-right">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 tabular-nums">
            {inn.batters.map((b) => (
              <tr key={b.name} className={b.onCrease ? 'bg-emerald-500/5' : ''}>
                <td className="px-3 py-2">
                  <div className="font-semibold text-slate-100">
                    {b.name}
                    {b.onCrease && <span className="ml-1 text-emerald-400">*</span>}
                  </div>
                  <div className="text-[11px] text-slate-400">{b.dismissal}</div>
                </td>
                <td className="px-2 py-2 text-right font-bold text-white">{b.runs}</td>
                <td className="px-2 py-2 text-right text-slate-300">{b.balls}</td>
                <td className="px-2 py-2 text-right text-slate-300">{b.fours}</td>
                <td className="px-2 py-2 text-right text-slate-300">{b.sixes}</td>
                <td className="px-3 py-2 text-right text-slate-300">{b.strikeRate}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/90 px-3 py-2 text-xs">
          <span className="text-slate-400">
            Extras: <strong className="text-slate-200">{inn.extras.total}</strong> (wd{' '}
            {inn.extras.wides}, nb {inn.extras.noballs}, b {inn.extras.byes}, lb{' '}
            {inn.extras.legByes})
          </span>
          <span className="font-bold tabular-nums text-white">
            Total: {inn.runs}/{inn.wickets} ({inn.overs} ov, RR {inn.runRate})
          </span>
        </div>
      </div>

      {/* Bowling Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-3 py-2.5">Bowler</th>
              <th className="px-2 py-2.5 text-right">O</th>
              <th className="px-2 py-2.5 text-right">R</th>
              <th className="px-2 py-2.5 text-right">W</th>
              <th className="px-2 py-2.5 text-right">Dots</th>
              <th className="px-3 py-2.5 text-right">Econ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 tabular-nums">
            {inn.bowlers.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                  No overs bowled yet
                </td>
              </tr>
            ) : (
              inn.bowlers.map((bw) => (
                <tr key={bw.name}>
                  <td className="px-3 py-2 font-semibold text-slate-100">{bw.name}</td>
                  <td className="px-2 py-2 text-right text-slate-300">{bw.overs}</td>
                  <td className="px-2 py-2 text-right text-slate-300">{bw.runsConceded}</td>
                  <td className="px-2 py-2 text-right font-bold text-emerald-400">{bw.wickets}</td>
                  <td className="px-2 py-2 text-right text-slate-300">{bw.dots}</td>
                  <td className="px-3 py-2 text-right text-slate-300">{bw.economy}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Fall of Wickets */}
      {inn.fallOfWickets.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Fall of Wickets
          </h4>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {inn.fallOfWickets.map((f) => (
              <span
                key={f.wicketNumber}
                className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] tabular-nums text-slate-200"
              >
                <strong className="text-rose-400">
                  {f.wicketNumber}-{f.score}
                </strong>{' '}
                ({f.batsman}, {f.over})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ScorecardPanel({ match }: ScorecardPanelProps) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(match.currentInnings);
  const activeInn =
    selectedInnings === 2 && match.inningsData[2] ? match.inningsData[2] : match.inningsData[1];

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 shadow-lg">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">Scorecard</h2>
        <div className="flex rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
          <button
            type="button"
            onClick={() => setSelectedInnings(1)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
              selectedInnings === 1 || !match.inningsData[2]
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {match.inningsData[1].battingShortName} ({match.inningsData[1].runs}/
            {match.inningsData[1].wickets})
          </button>
          {match.inningsData[2] && (
            <button
              type="button"
              onClick={() => setSelectedInnings(2)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                selectedInnings === 2
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {match.inningsData[2].battingShortName} ({match.inningsData[2].runs}/
              {match.inningsData[2].wickets})
            </button>
          )}
        </div>
      </div>

      <InningsCard inn={activeInn} />
    </div>
  );
}
