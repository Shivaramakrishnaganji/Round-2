import { Bot, ClipboardList, MessageSquare, Radio, RefreshCw, Target } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { AdminModal } from './components/AdminModal';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthModal } from './components/AuthModal';
import { ChatPanel } from './components/ChatPanel';
import { Header } from './components/Header';
import { LiveFeedPanel } from './components/LiveFeedPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScoreboardHero } from './components/ScoreboardHero';
import { ScorecardPanel } from './components/ScorecardPanel';
import { useMatchSocket } from './hooks/useMatchSocket';
import type { BallRecord, MatchSnapshot, PredictionBucket, PredictionRecord, User } from './types';

type MobileTab = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';

const TOKEN_KEY = 'krikbuzz_auth_token_v1';
const ALERTS_KEY = 'krikbuzz_wicket_alerts_v1';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function App() {
  const matchId = 'demo';
  const [mobileTab, setMobileTab] = useState<MobileTab>('live');
  const [desktopRightTab, setDesktopRightTab] = useState<'chat' | 'ask'>('chat');
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<User | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState<boolean>(
    () => localStorage.getItem(ALERTS_KEY) === 'true'
  );
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const handleWicketAlert = useCallback(
    async (ball: BallRecord, currentMatch: MatchSnapshot) => {
      if (!wicketAlertsEnabled || typeof window === 'undefined' || !('Notification' in window)) {
        return;
      }
      if (Notification.permission !== 'granted') return;

      const title = `WICKET! ${currentMatch.shortTitle}`;
      const body = `${ball.batsman} out (${ball.wicketType || 'wicket'})! ${currentMatch.battingTeam} ${ball.totalRuns}/${ball.totalWickets} (${ball.oversDisplay} ov)`;

      try {
        const reg = await navigator.serviceWorker?.ready;
        if (reg) {
          await reg.showNotification(title, {
            body,
            icon: '/icon.svg',
            badge: '/icon.svg',
            tag: `wicket-${ball.seq}`,
          });
          return;
        }
      } catch {
        // Fallback to window Notification below
      }
      new Notification(title, { body, icon: '/icon.svg' });
    },
    [wicketAlertsEnabled]
  );

  const refreshPredictions = useCallback(
    async (activeToken: string | null) => {
      if (!activeToken) {
        setMyPredictions([]);
        return;
      }
      try {
        const res = await api.getMyPredictions(matchId, activeToken);
        setMyPredictions(res.predictions);
      } catch {
        // Ignore prediction fetch errors when offline
      }
    },
    [matchId]
  );

  const handleOverScored = useCallback(
    (info: { innings: number; over: number; actualRuns: number; actualBucket: string }) => {
      showToast(
        `Over ${info.over} scored ${info.actualRuns} runs (${info.actualBucket}) — Leaderboard updated!`
      );
      void refreshPredictions(token);
    },
    [refreshPredictions, showToast, token]
  );

  const { match, balls, chat, leaderboard, status, loading, wakingUp, error, cachedTimestamp, retry } =
    useMatchSocket(matchId, handleWicketAlert, handleOverScored);

  const matchEdition = match?.edition;
  useEffect(() => {
    if (token && matchEdition !== undefined) {
      void refreshPredictions(token);
    }
  }, [token, matchEdition, refreshPredictions]);

  // Restore authenticated user session
  useEffect(() => {
    if (!token) {
      setUser(null);
      setMyPredictions([]);
      return;
    }
    api
      .me(token)
      .then((res) => {
        setUser(res.user);
        return refreshPredictions(token);
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setUser(null);
      });
  }, [token, refreshPredictions]);

  const handleLogin = async (email: string, password: string) => {
    const res = await api.login({ email, password });
    localStorage.setItem(TOKEN_KEY, res.token);
    setToken(res.token);
    setUser(res.user);
    await refreshPredictions(res.token);
    return res.user;
  };

  const handleSignup = async (email: string, password: string, name: string) => {
    const res = await api.signup({ email, password, name });
    localStorage.setItem(TOKEN_KEY, res.token);
    setToken(res.token);
    setUser(res.user);
    await refreshPredictions(res.token);
    return res.user;
  };

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setMyPredictions([]);
  };

  const handleToggleWicketAlerts = async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      localStorage.setItem(ALERTS_KEY, 'false');
      showToast('Wicket push notifications disabled.');
      return;
    }

    if (typeof window === 'undefined' || !('Notification' in window)) {
      showToast('Notifications are not supported in this browser.');
      return;
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      showToast('Notification permission denied by browser.');
      return;
    }

    setWicketAlertsEnabled(true);
    localStorage.setItem(ALERTS_KEY, 'true');
    showToast('Wicket push alerts enabled!');

    try {
      const vapid = await api.getVapidKey();
      if (vapid.webPushEnabled && vapid.publicKey && navigator.serviceWorker) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
        });
        await api.subscribePush(matchId, sub.toJSON());
      }
    } catch {
      // Browser SW Notification API fallback remains active even without VAPID push server
    }
  };

  const handleSubmitPrediction = async (
    innings: 1 | 2,
    over: number,
    bucket: PredictionBucket
  ) => {
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    const res = await api.submitPrediction(matchId, { innings, over, bucket }, token);
    setMyPredictions((prev) => [...prev, res.prediction]);
  };

  const handleSendChat = async (text: string) => {
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    await api.sendChat(matchId, text, token);
  };

  const handleAsk = (question: string) => api.askMatch(matchId, question, token);

  const handleSimulate = async (payload: Record<string, unknown>) => {
    if (!token) return;
    await api.simulate(matchId, payload, token);
  };

  return (
    <div className="min-h-screen bg-[#090d16] pb-20 text-slate-100 lg:pb-8">
      <Header
        status={status}
        lastSeq={match?.lastSeq ?? 0}
        user={user}
        wicketAlertsEnabled={wicketAlertsEnabled}
        onToggleWicketAlerts={() => void handleToggleWicketAlerts()}
        onOpenAuth={() => setAuthModalOpen(true)}
        onOpenAdmin={() => setAdminModalOpen(true)}
        onLogout={handleLogout}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-20 right-4 z-40 max-w-xs rounded-xl border border-emerald-500/40 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-emerald-200 shadow-xl backdrop-blur lg:bottom-6"
        >
          {toast}
        </div>
      )}

      <main className="mx-auto max-w-7xl px-3 pt-4 sm:px-6">
        {loading && !match ? (
          <div className="space-y-4">
            {wakingUp && (
              <div
                role="status"
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
              >
                Waking up live match server (cold start can take ~30–50 seconds on free tier). Retrying automatically...
              </div>
            )}
            <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70" />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="h-72 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70" />
              <div className="h-72 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70" />
              <div className="h-72 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70" />
            </div>
          </div>
        ) : error && !match ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center">
            <p className="text-sm text-rose-200">{error}</p>
            <button
              type="button"
              onClick={() => void retry()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Connection
            </button>
          </div>
        ) : match ? (
          <>
            <ScoreboardHero match={match} balls={balls} cachedTimestamp={cachedTimestamp} />

            {/* Mobile View (tabs) */}
            <div className="mt-4 lg:hidden">
              {mobileTab === 'live' && (
                <LiveFeedPanel balls={balls} summaries={match.inningsSummaries} />
              )}
              {mobileTab === 'scorecard' && <ScorecardPanel match={match} />}
              {mobileTab === 'predict' && (
                <PredictionsPanel
                  match={match}
                  user={user}
                  myPredictions={myPredictions}
                  leaderboard={leaderboard}
                  onSubmitPrediction={handleSubmitPrediction}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {mobileTab === 'chat' && (
                <ChatPanel
                  messages={chat}
                  user={user}
                  onSendChat={handleSendChat}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {mobileTab === 'ask' && <AskMatchPanel onAsk={handleAsk} />}
            </div>

            {/* Desktop 3-Column Broadcast Layout */}
            <div className="mt-5 hidden grid-cols-12 gap-5 lg:grid">
              <div className="col-span-4 space-y-5">
                <PredictionsPanel
                  match={match}
                  user={user}
                  myPredictions={myPredictions}
                  leaderboard={leaderboard}
                  onSubmitPrediction={handleSubmitPrediction}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
                <ScorecardPanel match={match} />
              </div>

              <div className="col-span-5">
                <LiveFeedPanel balls={balls} summaries={match.inningsSummaries} />
              </div>

              <div className="col-span-3 space-y-3">
                <div className="grid grid-cols-2 rounded-xl border border-slate-800 bg-[#111827] p-1">
                  <button
                    type="button"
                    onClick={() => setDesktopRightTab('chat')}
                    className={`rounded-lg py-1.5 text-xs font-bold transition ${
                      desktopRightTab === 'chat'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Fan Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => setDesktopRightTab('ask')}
                    className={`rounded-lg py-1.5 text-xs font-bold transition ${
                      desktopRightTab === 'ask'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Ask AI (Voice)
                  </button>
                </div>

                {desktopRightTab === 'chat' ? (
                  <ChatPanel
                    messages={chat}
                    user={user}
                    onSendChat={handleSendChat}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                ) : (
                  <AskMatchPanel onAsk={handleAsk} />
                )}
              </div>
            </div>
          </>
        ) : null}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Match sections"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-800 bg-[#090d16]/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-5">
          {[
            { id: 'live' as const, label: 'Live', icon: Radio },
            { id: 'scorecard' as const, label: 'Scorecard', icon: ClipboardList },
            { id: 'predict' as const, label: 'Predict', icon: Target },
            { id: 'chat' as const, label: 'Chat', icon: MessageSquare },
            { id: 'ask' as const, label: 'Ask AI', icon: Bot },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMobileTab(tab.id)}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold transition ${
                  active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={handleLogin}
        onSignup={handleSignup}
      />

      {match && (
        <AdminModal
          open={adminModalOpen}
          match={match}
          onClose={() => setAdminModalOpen(false)}
          onSimulate={handleSimulate}
        />
      )}
    </div>
  );
}
export default App;
