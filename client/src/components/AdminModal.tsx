import { FastForward, Pause, Play, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import type { MatchSnapshot } from '../types';

interface AdminModalProps {
  open: boolean;
  match: MatchSnapshot;
  onClose: () => void;
  onSimulate: (payload: Record<string, unknown>) => Promise<void>;
}

export function AdminModal({ open, match, onClose, onSimulate }: AdminModalProps) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const trigger = async (label: string, payload: Record<string, unknown>) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onSimulate(payload);
      setStatusMsg(`Executed: ${label}`);
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Simulation command failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-[#111827] p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-amber-400" aria-hidden="true" />
            <h2 id="admin-modal-title" className="text-base font-bold text-white">
              Admin Ball Simulator Controls
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close simulator modal"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-2 text-xs text-slate-400">
          Match <strong className="text-slate-200">{match.id}</strong> · Edition #{match.edition} ·{' '}
          {match.runs}/{match.wickets} ({match.overs} ov) · Auto-loop:{' '}
          <strong className={match.simulatorRunning ? 'text-emerald-400' : 'text-amber-400'}>
            {match.simulatorRunning ? 'RUNNING' : 'PAUSED'}
          </strong>
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void trigger('Next Random Ball', { action: 'ball' })}
            className="rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            Next Ball
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void trigger('Complete Over', { action: 'over' })}
            className="inline-flex items-center justify-center gap-1 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white ring-1 ring-slate-700 hover:bg-slate-700 disabled:opacity-50"
          >
            <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
            Finish Over
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void trigger('Six (6 runs)', { action: 'ball', runs: 6 })}
            className="rounded-xl bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25 disabled:opacity-50"
          >
            Bowl a SIX (6)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void trigger('Wicket', { action: 'ball', runs: 0, isWicket: true, wicketType: 'caught' })
            }
            className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25 disabled:opacity-50"
          >
            Bowl a WICKET
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void trigger(match.simulatorRunning ? 'Pause Auto-Loop' : 'Resume Auto-Loop', {
                action: match.simulatorRunning ? 'pause' : 'start',
              })
            }
            className="inline-flex items-center justify-center gap-1 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-amber-300 ring-1 ring-slate-700 hover:bg-slate-700 disabled:opacity-50"
          >
            {match.simulatorRunning ? (
              <>
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                Pause Auto-Loop
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Resume Auto-Loop
              </>
            )}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void trigger('New Match Edition', { action: 'reset' })}
            className="inline-flex items-center justify-center gap-1 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            New Edition
          </button>
        </div>

        {statusMsg && (
          <div role="status" className="mt-3 rounded-lg bg-slate-800 px-3 py-2 text-xs text-slate-200">
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
}
