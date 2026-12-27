import { apiUrl } from './config';
import type {
  BallRecord,
  ChatMessage,
  LeaderboardEntry,
  MatchSnapshot,
  PredictionBucket,
  PredictionRecord,
  User,
} from './types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly retryAfterMs?: number;

  constructor(status: number, message: string, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(apiUrl(path), { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.error || `Request failed (${res.status})`),
      typeof data.retryAfterMs === 'number' ? data.retryAfterMs : undefined
    );
  }
  return data as T;
}

export const api = {
  signup(payload: { email: string; password: string; name: string }) {
    return request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  login(payload: { email: string; password: string }) {
    return request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  me(token: string) {
    return request<{ user: User }>('/api/auth/me', {}, token);
  },
  getMatches() {
    return request<{ matches: MatchSnapshot[] }>('/api/matches');
  },
  getMatch(id: string) {
    return request<{ match: MatchSnapshot }>(`/api/matches/${encodeURIComponent(id)}`);
  },
  getBallsSince(id: string, since: number) {
    return request<{ balls: BallRecord[] }>(
      `/api/matches/${encodeURIComponent(id)}/balls?since=${since}`
    );
  },
  submitPrediction(
    id: string,
    payload: { innings: 1 | 2; over: number; bucket: PredictionBucket },
    token: string
  ) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(id)}/predictions`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },
  getMyPredictions(id: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(id)}/predictions`,
      {},
      token
    );
  },
  getLeaderboard(id: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(id)}/leaderboard`
    );
  },
  getChat(id: string) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(id)}/chat`
    );
  },
  sendChat(id: string, text: string, token: string) {
    return request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(id)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token
    );
  },
  askMatch(id: string, question: string, token?: string | null) {
    return request<{ answer: string; grounded: boolean; refused: boolean; source: string }>(
      `/api/matches/${encodeURIComponent(id)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
      token
    );
  },
  simulate(
    id: string,
    payload: Record<string, unknown>,
    token: string
  ) {
    return request<{ ball?: BallRecord; balls?: BallRecord[]; match: MatchSnapshot }>(
      `/api/matches/${encodeURIComponent(id)}/simulate`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },
  getVapidKey() {
    return request<{ webPushEnabled: boolean; publicKey: string | null }>(
      '/api/push/vapid-public-key'
    );
  },
  subscribePush(matchId: string, subscription: PushSubscriptionJSON) {
    return request<{ ok: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ matchId, subscription }),
    });
  },
};
