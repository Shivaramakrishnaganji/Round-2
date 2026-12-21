import type { BallRecord, MatchSnapshot } from '../types';

const SNAPSHOT_KEY = 'krikbuzz_offline_snapshot_v1';
const BALLS_KEY = 'krikbuzz_offline_balls_v1';

export interface CachedScorecard {
  snapshot: MatchSnapshot;
  balls: BallRecord[];
  cachedAt: string;
}

export function saveOfflineSnapshot(snapshot: MatchSnapshot, balls: BallRecord[]): void {
  try {
    localStorage.setItem(
      SNAPSHOT_KEY,
      JSON.stringify({
        snapshot,
        cachedAt: new Date().toISOString(),
      })
    );
    localStorage.setItem(BALLS_KEY, JSON.stringify(balls.slice(0, 60)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineSnapshot(): CachedScorecard | null {
  try {
    const rawSnap = localStorage.getItem(SNAPSHOT_KEY);
    if (!rawSnap) return null;
    const parsedSnap = JSON.parse(rawSnap) as { snapshot: MatchSnapshot; cachedAt: string };
    const rawBalls = localStorage.getItem(BALLS_KEY);
    const balls = rawBalls ? (JSON.parse(rawBalls) as BallRecord[]) : parsedSnap.snapshot.recentBalls;
    return {
      snapshot: parsedSnap.snapshot,
      balls,
      cachedAt: parsedSnap.cachedAt,
    };
  } catch {
    return null;
  }
}
