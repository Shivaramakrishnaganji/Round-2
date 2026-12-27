import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { wsUrl } from '../config';
import type {
  BallRecord,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchSnapshot,
} from '../types';
import { loadOfflineSnapshot, saveOfflineSnapshot } from '../utils/offlineCache';

export type SocketStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

interface WsPayload {
  type: string;
  seq?: number;
  edition?: number;
  match?: MatchSnapshot;
  ball?: BallRecord;
  replay?: boolean;
  commentary?: string;
  source?: 'llm' | 'fallback';
  message?: ChatMessage;
  chat?: ChatMessage[];
  leaderboard?: LeaderboardEntry[];
  summary?: InningsSummary;
}

export function useMatchSocket(
  matchId: string,
  onWicket?: (ball: BallRecord, match: MatchSnapshot) => void,
  onOverScored?: (info: { innings: number; over: number; actualRuns: number; actualBucket: string }) => void
) {
  const [match, setMatch] = useState<MatchSnapshot | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [status, setStatus] = useState<SocketStatus>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connecting'
  );
  const [loading, setLoading] = useState(true);
  const [wakingUp, setWakingUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cachedTimestamp, setCachedTimestamp] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(0);
  const matchRef = useRef<MatchSnapshot | null>(null);
  const ballsRef = useRef<BallRecord[]>([]);
  const reconnectAttemptRef = useRef<number>(0);
  const initAttemptRef = useRef<number>(0);
  const initRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onWicketRef = useRef(onWicket);
  const onOverScoredRef = useRef(onOverScored);
  onWicketRef.current = onWicket;
  onOverScoredRef.current = onOverScored;

  const mergeBalls = useCallback((incoming: BallRecord[], currentEdition?: number) => {
    const map = new Map<number, BallRecord>();
    for (const b of ballsRef.current) {
      if (currentEdition === undefined || b.edition === currentEdition) {
        map.set(b.seq, b);
      }
    }
    for (const b of incoming) {
      if (currentEdition === undefined || b.edition === currentEdition) {
        map.set(b.seq, b);
      }
    }
    const merged = Array.from(map.values()).sort((a, b) => b.seq - a.seq);
    ballsRef.current = merged;
    setBalls(merged);
    if (merged.length > 0 && merged[0].seq > lastSeqRef.current) {
      lastSeqRef.current = merged[0].seq;
    }
    return merged;
  }, []);

  const refreshInitialData = useCallback(async () => {
    if (initRetryTimerRef.current) {
      clearTimeout(initRetryTimerRef.current);
      initRetryTimerRef.current = null;
    }

    try {
      const [{ match: m }, { leaderboard: lb }, { messages }] = await Promise.all([
        api.getMatch(matchId),
        api.getLeaderboard(matchId),
        api.getChat(matchId),
      ]);
      const { balls: allBalls } = await api.getBallsSince(matchId, 0);
      matchRef.current = m;
      setMatch(m);
      setLeaderboard(lb);
      setChat(messages);
      const editionBalls = allBalls.filter((b) => b.edition === m.edition);
      const merged = mergeBalls(editionBalls, m.edition);
      lastSeqRef.current = Math.max(lastSeqRef.current, m.lastSeq);
      setCachedTimestamp(null);
      setError(null);
      setWakingUp(false);
      setLoading(false);
      initAttemptRef.current = 0;
      saveOfflineSnapshot(m, merged);
    } catch {
      const cached = loadOfflineSnapshot();
      if (cached && cached.snapshot.id === matchId) {
        matchRef.current = cached.snapshot;
        setMatch(cached.snapshot);
        ballsRef.current = cached.balls;
        setBalls(cached.balls);
        lastSeqRef.current = cached.snapshot.lastSeq;
        setCachedTimestamp(cached.cachedAt);
        setStatus('offline');
        setWakingUp(false);
        setLoading(false);
      } else if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        initAttemptRef.current < 15 &&
        !matchRef.current
      ) {
        // Tolerate Render free-tier cold start (~35-55s) before surfacing fatal error
        initAttemptRef.current += 1;
        setWakingUp(true);
        initRetryTimerRef.current = setTimeout(() => {
          void refreshInitialData();
        }, 3500);
      } else {
        setWakingUp(false);
        setLoading(false);
        setError('Unable to load live match data. Please check your connection or backend URL.');
      }
    }
  }, [matchId, mergeBalls]);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    void refreshInitialData();

    const connect = () => {
      if (!active) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        return;
      }

      const sinceParam = lastSeqRef.current > 0 ? `&since=${lastSeqRef.current}` : '';
      const url = wsUrl(`/ws?matchId=${encodeURIComponent(matchId)}${sinceParam}`);

      setStatus(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (!active) return;
        reconnectAttemptRef.current = 0;
        setStatus('connected');
        setCachedTimestamp(null);
        setWakingUp(false);
        setError(null);
      };

      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const data = JSON.parse(String(evt.data)) as WsPayload;

          if (data.type === 'snapshot' && data.match) {
            matchRef.current = data.match;
            setMatch(data.match);
            lastSeqRef.current = Math.max(lastSeqRef.current, data.match.lastSeq);
            if (Array.isArray(data.chat)) {
              setChat(data.chat);
            }
            const nextBalls = mergeBalls(data.match.recentBalls, data.match.edition);
            saveOfflineSnapshot(data.match, nextBalls);
            setWakingUp(false);
            setLoading(false);
            setError(null);
            return;
          }

          if (data.type === 'ball' && data.ball) {
            if (data.ball.seq > lastSeqRef.current) {
              lastSeqRef.current = data.ball.seq;
            }
            const nextMatch = data.match || matchRef.current;
            if (data.match) {
              matchRef.current = data.match;
              setMatch(data.match);
            }
            const edition = data.match?.edition ?? data.ball.edition;
            const nextBalls = mergeBalls([data.ball], edition);
            if (nextMatch) {
              saveOfflineSnapshot(nextMatch, nextBalls);
            }
            if (!data.replay && data.ball.isWicket && nextMatch) {
              onWicketRef.current?.(data.ball, nextMatch);
            }
            return;
          }

          if (data.type === 'commentary_update' && data.seq && data.commentary) {
            const updated = ballsRef.current.map((b) =>
              b.seq === data.seq
                ? { ...b, commentary: data.commentary!, commentarySource: data.source || 'llm' }
                : b
            );
            ballsRef.current = updated;
            setBalls(updated);
            return;
          }

          if (data.type === 'chat' && data.message) {
            setChat((prev) => {
              if (prev.some((m) => m.id === data.message!.id)) return prev;
              return [...prev.slice(-79), data.message!];
            });
            return;
          }

          if (data.type === 'predictions_scored' && Array.isArray(data.leaderboard)) {
            setLeaderboard(data.leaderboard);
            onOverScoredRef.current?.({
              innings: (data as unknown as { innings: number }).innings,
              over: (data as unknown as { over: number }).over,
              actualRuns: (data as unknown as { actualRuns: number }).actualRuns,
              actualBucket: (data as unknown as { actualBucket: string }).actualBucket,
            });
            return;
          }

          if (data.type === 'innings_summary' && data.summary) {
            setMatch((prev) => {
              if (!prev) return prev;
              const filtered = prev.inningsSummaries.filter(
                (s) => !(s.edition === data.summary!.edition && s.innings === data.summary!.innings)
              );
              const next = {
                ...prev,
                inningsSummaries: [...filtered, data.summary!].sort(
                  (a, b) => a.innings - b.innings
                ),
              };
              matchRef.current = next;
              return next;
            });
            return;
          }

          if (data.type === 'match_state' && data.match) {
            matchRef.current = data.match;
            setMatch(data.match);
            const nextBalls = mergeBalls(data.match.recentBalls, data.match.edition);
            saveOfflineSnapshot(data.match, nextBalls);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!active) return;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setStatus('offline');
          return;
        }
        reconnectAttemptRef.current += 1;
        setStatus('reconnecting');
        const delay = Math.min(8000, 600 * Math.pow(1.6, reconnectAttemptRef.current - 1));
        retryTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    const handleOnline = () => {
      reconnectAttemptRef.current = 0;
      if (ws) ws.close();
      connect();
    };
    const handleOffline = () => {
      setStatus('offline');
      const cached = loadOfflineSnapshot();
      if (cached) setCachedTimestamp(cached.cachedAt);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      if (initRetryTimerRef.current) clearTimeout(initRetryTimerRef.current);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      ws?.close();
    };
  }, [matchId, mergeBalls, refreshInitialData]);

  return {
    match,
    balls,
    chat,
    leaderboard,
    status,
    loading,
    wakingUp,
    error,
    cachedTimestamp,
    retry: () => {
      initAttemptRef.current = 0;
      return refreshInitialData();
    },
  };
}
