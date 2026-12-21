import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createAppRuntime, type AppRuntime } from '../../server/src/app.js';
import { loadConfig } from '../../server/src/config.js';

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

describe('M3 Realtime WebSocket 50-client fan-out & reconnect replay', () => {
  let runtime: AppRuntime;
  let baseUrl: string;
  let wsBaseUrl: string;
  let tempDir: string;
  let adminToken: string;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-ws-'));
    const cfg = {
      ...loadConfig(),
      port: 0,
      sqlitePath: path.join(tempDir, 'ws.db'),
      databaseUrl: '',
      redisUrl: '',
      simulatorEnabled: false,
      llmProvider: 'deterministic' as const,
    };
    runtime = await createAppRuntime(cfg);
    await runtime.start();
    const addr = runtime.httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected numeric server port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cfg.demoAdminEmail, password: cfg.demoAdminPassword }),
    });
    adminToken = ((await loginRes.json()) as { token: string }).token;
  });

  afterAll(async () => {
    await runtime.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('fans out a ball to 50 concurrent WebSocket clients within < 1000ms', async () => {
    const sockets = await Promise.all(
      Array.from({ length: 50 }, () => openWs(`${wsBaseUrl}/ws?matchId=demo`))
    );

    // Wait briefly for initial snapshots to settle
    await new Promise((r) => setTimeout(r, 80));

    const t0 = performance.now();
    const receivedByClient = new Promise<number[]>((resolve, reject) => {
      const seqs = new Array<number>(50).fill(-1);
      let count = 0;
      const timer = setTimeout(
        () => reject(new Error(`Only ${count}/50 clients received ball within 1s`)),
        1000
      );

      sockets.forEach((ws, idx) => {
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
          if (msg.type === 'ball' && typeof msg.seq === 'number' && seqs[idx] === -1) {
            seqs[idx] = msg.seq;
            count += 1;
            if (count === 50) {
              clearTimeout(timer);
              resolve(seqs);
            }
          }
        });
      });
    });

    const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(simRes.status).toBe(200);
    const simData = (await simRes.json()) as { ball: { seq: number } };

    const seqs = await receivedByClient;
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(1000);
    expect(seqs.every((s) => s === simData.ball.seq)).toBe(true);

    sockets.forEach((s) => s.close());
  });

  it('replays every missed ball in strict order before live balls on ?since=<seq>', async () => {
    const matchesRes = await fetch(`${baseUrl}/api/matches/demo`);
    const lastSeqBefore = ((await matchesRes.json()) as { match: { lastSeq: number } }).match
      .lastSeq;

    // Simulate 4 balls while client is disconnected
    for (let i = 0; i < 4; i += 1) {
      await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
    }

    // Reconnect with since=lastSeqBefore while simultaneously delivering a 5th live ball
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=${lastSeqBefore}`);
    const receivedSeqs: number[] = [];

    const done = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Expected 5 balls, got: ${receivedSeqs.join(',')}`)),
        3000
      );
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          receivedSeqs.push(msg.seq);
          if (receivedSeqs.length === 5) {
            clearTimeout(timeout);
            resolve();
          }
        }
      });
      ws.once('open', () => {
        void fetch(`${baseUrl}/api/matches/demo/simulate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
      });
    });

    await done;
    ws.close();

    expect(receivedSeqs).toEqual([
      lastSeqBefore + 1,
      lastSeqBefore + 2,
      lastSeqBefore + 3,
      lastSeqBefore + 4,
      lastSeqBefore + 5,
    ]);
  });
});
