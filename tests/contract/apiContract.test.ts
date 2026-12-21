import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppRuntime, type AppRuntime } from '../../server/src/app.js';
import { loadConfig } from '../../server/src/config.js';

describe('Required API Contract & Core Requirements (M1-M6, G2)', () => {
  let runtime: AppRuntime;
  let baseUrl: string;
  let tempDir: string;
  let adminToken: string;
  let fanToken: string;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-contract-'));
    const cfg = {
      ...loadConfig(),
      port: 0,
      sqlitePath: path.join(tempDir, 'contract.db'),
      databaseUrl: '',
      redisUrl: '',
      simulatorEnabled: false,
      llmProvider: 'deterministic' as const,
      demoOversLimit: 2,
    };
    runtime = await createAppRuntime(cfg);
    await runtime.start();
    const addr = runtime.httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected numeric server port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await runtime.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe('ok');
  });

  it('M1: signup always assigns role fan (even if admin requested), login & server-side RBAC work', async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'testfan1@krikbuzz.live',
        password: 'Password123',
        name: 'Test Fan',
        role: 'admin',
      }),
    });
    expect(signupRes.status).toBe(201);
    const signupData = (await signupRes.json()) as {
      token: string;
      user: { email: string; role: string };
    };
    expect(signupData.token).toBeTruthy();
    expect(signupData.user.role).toBe('fan');
    fanToken = signupData.token;

    // Duplicate signup returns 409
    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'testfan1@krikbuzz.live',
        password: 'Password123',
        name: 'Dup Fan',
      }),
    });
    expect(dupRes.status).toBe(409);

    // Fan cannot simulate (403); unauthenticated cannot simulate (401)
    const noAuthSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    expect(noAuthSim.status).toBe(401);

    const fanSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    expect(fanSim.status).toBe(403);

    // Admin login
    const cfg = loadConfig();
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cfg.demoAdminEmail, password: cfg.demoAdminPassword }),
    });
    expect(adminLoginRes.status).toBe(200);
    const adminData = (await adminLoginRes.json()) as {
      token: string;
      user: { role: string };
    };
    expect(adminData.user.role).toBe('admin');
    adminToken = adminData.token;
  });

  it('M2 + M4 + G2: balls sequence, over predictions locking/scoring, leaderboard, and innings summary', async () => {
    // Predict Over 1 before it starts -> allowed
    const pred1 = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(pred1.status).toBe(201);

    // Duplicate prediction for Over 1 -> rejected (409)
    const dupPred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    expect(dupPred.status).toBe(409);

    // Admin delivers 1st ball of Over 1 (2 runs)
    const sim1 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ runs: 2 }),
    });
    expect(sim1.status).toBe(200);
    const sim1Data = (await sim1.json()) as { ball: { seq: number; over: number } };
    expect(sim1Data.ball.seq).toBe(1);

    // Over 1 has started -> new user trying to predict Over 1 must be locked (409)
    const signup2 = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'latefan@krikbuzz.live',
        password: 'Password123',
        name: 'Late Fan',
      }),
    });
    const fan2Token = ((await signup2.json()) as { token: string }).token;

    const lockedPred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fan2Token}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(lockedPred.status).toBe(409);

    // Fan 2 predicts Over 2 ('0-5') while Over 1 is active
    const pred2 = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fan2Token}`,
      },
      body: JSON.stringify({ innings: 1, over: 2, bucket: '0-5' }),
    });
    expect(pred2.status).toBe(201);

    // Deliver 5 more 1-run legal balls (Over 1 total = 2 + 5 = 7 runs -> bucket '6-10' -> 10 points for fan1!)
    for (let i = 0; i < 5; i += 1) {
      const r = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ runs: 1 }),
      });
      expect(r.status).toBe(200);
    }

    // Check GET /api/matches/demo/balls?since=3
    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=3`);
    expect(ballsRes.status).toBe(200);
    const ballsData = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    expect(ballsData.balls.map((b) => b.seq)).toEqual([4, 5, 6]);

    // Check leaderboard: Test Fan scored 10 points!
    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    expect(lbRes.status).toBe(200);
    const lbData = (await lbRes.json()) as {
      leaderboard: Array<{ userName: string; points: number }>;
    };
    expect(lbData.leaderboard[0]).toMatchObject({ userName: 'Test Fan', points: 10 });

    // Complete Over 2 (4 runs total -> '0-5') to finish Innings 1 and trigger G2 AI summary
    const over2Runs = [0, 1, 1, 2, 0, 0];
    for (const runs of over2Runs) {
      await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ runs }),
      });
    }

    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    expect(matchesRes.status).toBe(200);
    const matchesData = (await matchesRes.json()) as {
      matches: Array<{
        id: string;
        currentInnings: number;
        inningsSummaries: Array<{ innings: number; highlights: string[] }>;
      }>;
    };
    const demo = matchesData.matches.find((m) => m.id === 'demo')!;
    expect(demo.currentInnings).toBe(2);
    expect(demo.inningsSummaries.length).toBe(1);
    expect(demo.inningsSummaries[0].highlights).toHaveLength(3);
  });

  it('M5: Fan chat AI moderation returns 422 on abuse and 429 on >5 msgs/10s', async () => {
    const abusiveRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'You f*cking idiot bowler' }),
    });
    expect(abusiveRes.status).toBe(422);

    // 5 valid messages succeed
    for (let i = 1; i <= 5; i += 1) {
      const okRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ text: `Great shot #${i}!` }),
      });
      expect(okRes.status).toBe(201);
    }

    // 6th within 10s returns 429
    const limitedRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'Message 6 should rate limit' }),
    });
    expect(limitedRes.status).toBe(429);
  });

  it('M6(b): Ask the match answers strictly from stored stats and refuses unanswerable questions', async () => {
    const topRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    expect(topRes.status).toBe(200);
    const topData = (await topRes.json()) as { answer: string; refused: boolean };
    expect(topData.refused).toBe(false);
    expect(topData.answer).toMatch(/Rohit Sharma|Shubman Gill/);

    const weatherRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather forecast at Wankhede?' }),
    });
    expect(weatherRes.status).toBe(200);
    const weatherData = (await weatherRes.json()) as { answer: string; refused: boolean };
    expect(weatherData.refused).toBe(true);
    expect(weatherData.answer.toLowerCase()).toContain("can't answer");
  });
});
