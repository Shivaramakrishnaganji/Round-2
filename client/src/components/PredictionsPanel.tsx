import { Award, CheckCircle2, Clock, Lock, Target } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../api';
import type {
  LeaderboardEntry,
  MatchSnapshot,
  PredictionBucket,
  PredictionRecord,
  User,
} from '../types';

interface PredictionsPanelProps {
  match: MatchSnapshot;
  user: User | null;
  myPredictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  onSubmitPrediction: (
    innings: 1 | 2,
    over: number,
    bucket: PredictionBucket
  ) => Promise<void>;
  onRequireAuth: () => void;
}

const BUCKET_OPTIONS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0 – 5', hint: 'Tight over' },
  { value: '6-10', label: '6 – 10', hint: 'Balanced' },
  { value: '11+', label: '11+', hint: 'Big over' },
];

export function PredictionsPanel({
  match,
  user,
  myPredictions,
  leaderboard,
  onSubmitPrediction,
  onRequireAuth,
}: PredictionsPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const openTarget = match.openPrediction;
  const existingForOpen = openTarget
    ? myPredictions.find(
        (p) =>
          p.edition === match.edition &&
          p.innings === openTarget.innings &&
          p.over === openTarget.over
      )
    : undefined;

  const handlePick = async (bucket: PredictionBucket) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!openTarget) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await onSubmitPrediction(openTarget.innings, openTarget.over, bucket);
      setFeedback({
        type: 'ok',
        text: `Locked ${bucket} runs for Innings ${openTarget.innings}, Over ${openTarget.over}!`,
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save prediction.';
      setFeedback({ type: 'err', text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Over Prediction Card */}
      <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 shadow-lg">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
              Next Over Predictor
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">10 pts exact · 3 pts adjacent</span>
        </div>

        {!openTarget ? (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
            <Lock className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <span>Predictions are closed for this innings. New over opens shortly!</span>
          </div>
        ) : (
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-emerald-400">
                Predict Innings {openTarget.innings} · Over {openTarget.over}
              </span>
              {existingForOpen ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Picked {existingForOpen.bucket}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Locks when Over {openTarget.over} starts
                </span>
              )}
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-2">
              {BUCKET_OPTIONS.map((opt) => {
                const picked = existingForOpen?.bucket === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={submitting || Boolean(existingForOpen)}
                    onClick={() => void handlePick(opt.value)}
                    className={`rounded-xl border px-2 py-3 text-center transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                      picked
                        ? 'border-emerald-400 bg-emerald-500/20 text-white'
                        : existingForOpen
                          ? 'cursor-not-allowed border-slate-800 bg-slate-900/50 text-slate-500'
                          : 'border-slate-700 bg-slate-900/80 text-slate-100 hover:border-emerald-500/60 hover:bg-slate-800'
                    }`}
                  >
                    <div className="text-sm font-extrabold tabular-nums">{opt.label}</div>
                    <div className="mt-0.5 text-[10px] text-slate-400">{opt.hint}</div>
                  </button>
                );
              })}
            </div>

            {!user && (
              <p className="mt-2.5 text-center text-xs text-slate-400">
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="font-semibold text-emerald-400 underline hover:text-emerald-300"
                >
                  Sign in
                </button>{' '}
                to lock your prediction and climb the leaderboard.
              </p>
            )}
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`mt-3 rounded-lg px-3 py-2 text-xs ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                : 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {user && myPredictions.length > 0 && (
          <div className="mt-3 border-t border-slate-800 pt-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Your Picks (Match #{match.edition})
            </h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {myPredictions.map((p) => (
                <span
                  key={p.id}
                  className={`rounded-lg px-2 py-1 text-[11px] tabular-nums ring-1 ${
                    p.status === 'pending'
                      ? 'bg-slate-800 text-slate-300 ring-slate-700'
                      : p.points === 10
                        ? 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/40'
                        : p.points === 3
                          ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                          : 'bg-slate-900 text-slate-500 ring-slate-800'
                  }`}
                >
                  Inn {p.innings} Ov {p.over}: {p.bucket}{' '}
                  {p.status === 'scored' ? `(+${p.points} · actual ${p.actualRuns})` : '(Pending)'}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Live Leaderboard */}
      <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 shadow-lg">
        <div className="mb-3 flex items-center gap-2">
          <Award className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Prediction Leaderboard
          </h2>
        </div>

        {leaderboard.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-800 py-6 text-center text-xs text-slate-400">
            No scored predictions yet. Predict an over to top the board!
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-2">#</th>
                  <th className="py-2">Fan</th>
                  <th className="py-2 text-right">Exact</th>
                  <th className="py-2 text-right">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 tabular-nums">
                {leaderboard.slice(0, 10).map((entry) => (
                  <tr
                    key={entry.userId}
                    className={entry.userId === user?.id ? 'bg-emerald-500/10' : ''}
                  >
                    <td className="py-2 pr-2 font-bold text-slate-300">#{entry.rank}</td>
                    <td className="py-2 font-medium text-slate-100">{entry.userName}</td>
                    <td className="py-2 text-right text-slate-400">{entry.exactHits}</td>
                    <td className="py-2 text-right font-extrabold text-emerald-400">
                      {entry.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
