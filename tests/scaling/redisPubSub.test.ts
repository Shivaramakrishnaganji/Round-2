import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createAppRuntime, type AppRuntime } from '../../server/src/app.js';
import { loadConfig } from '../../server/src/config.js';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to get free port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function waitForPort(port: number, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tryConnect = () => {
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Port ${port} did not open within ${timeoutMs}ms`));
          return;
        }
        setTimeout(tryConnect, 100);
      });
    };
    tryConnect();
  });
}

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

describe('G1: Scale WebSocket hub across 2 instances via Redis pub/sub', () => {
  let redisProc: ChildProcess | null = null;
  let redisPort: number;
  let tempDir: string;
  let appA: AppRuntime;
  let appB: AppRuntime;
  let portA: number;
  let portB: number;
  let adminToken: string;
  let fanToken: string;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-redis-'));
    redisPort = await getFreePort();

    redisProc = spawn(
      'redis-server',
      ['--port', String(redisPort), '--save', '', '--appendonly', 'no', '--dir', tempDir],
      { stdio: 'ignore' }
    );
    await waitForPort(redisPort);

    const dbFile = path.join(tempDir, 'shared.db');
    const redisUrl = `redis://127.0.0.1:${redisPort}`;
    const baseCfg = loadConfig();

    appA = await createAppRuntime({
      ...baseCfg,
      port: 0,
      instanceId: 'instance-A',
      sqlitePath: dbFile,
      databaseUrl: '',
      redisUrl,
      simulatorEnabled: false,
      llmProvider: 'deterministic',
    });
    await appA.start();
    const addrA = appA.httpServer.address();
    if (!addrA || typeof addrA === 'string') throw new Error('Port A error');
    portA = addrA.port;

    appB = await createAppRuntime({
      ...baseCfg,
      port: 0,
      instanceId: 'instance-B',
      sqlitePath: dbFile,
      databaseUrl: '',
      redisUrl,
      simulatorEnabled: false,
      llmProvider: 'deterministic',
    });
    await appB.start();
    const addrB = appB.httpServer.address();
    if (!addrB || typeof addrB === 'string') throw new Error('Port B error');
    portB = addrB.port;

    const adminRes = await fetch(`http://127.0.0.1:${portA}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: baseCfg.demoAdminEmail, password: baseCfg.demoAdminPassword }),
    });
    adminToken = ((await adminRes.json()) as { token: string }).token;

    const fanRes = await fetch(`http://127.0.0.1:${portA}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: baseCfg.demoFanEmail, password: baseCfg.demoFanPassword }),
    });
    fanToken = ((await fanRes.json()) as { token: string }).token;
  });

  afterAll(async () => {
    await appA?.stop();
    await appB?.stop();
    if (redisProc && !redisProc.killed) {
      redisProc.kill();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('broadcasts balls and chat across Instance A and Instance B via Redis pub/sub', async () => {
    const clientOnA = await openWs(`ws://127.0.0.1:${portA}/ws?matchId=demo`);
    const clientOnB = await openWs(`ws://127.0.0.1:${portB}/ws?matchId=demo`);

    await new Promise((r) => setTimeout(r, 100));

    // Trigger ball on Instance A -> verify BOTH Client on A and Client on B receive it
    const ballPromises = Promise.all([
      new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Client A missed ball')), 1500);
        clientOnA.on('message', (raw) => {
          const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
          if (msg.type === 'ball' && msg.seq) {
            clearTimeout(timer);
            resolve(msg.seq);
          }
        });
      }),
      new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Client B missed ball')), 1500);
        clientOnB.on('message', (raw) => {
          const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
          if (msg.type === 'ball' && msg.seq) {
            clearTimeout(timer);
            resolve(msg.seq);
          }
        });
      }),
    ]);

    const simRes = await fetch(`http://127.0.0.1:${portA}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(simRes.status).toBe(200);
    const simSeq = ((await simRes.json()) as { ball: { seq: number } }).ball.seq;

    const [seqA, seqB] = await ballPromises;
    expect(seqA).toBe(simSeq);
    expect(seqB).toBe(simSeq);

    // Send chat on Instance B -> verify Client on A receives it via Redis pub/sub
    const chatReceivedOnA = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Client A missed chat from B')), 1500);
      clientOnA.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as {
          type: string;
          message?: { text: string };
        };
        if (msg.type === 'chat' && msg.message) {
          clearTimeout(timer);
          resolve(msg.message.text);
        }
      });
    });

    const chatRes = await fetch(`http://127.0.0.1:${portB}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'Cross-instance Redis cheer!' }),
    });
    expect(chatRes.status).toBe(201);
    expect(await chatReceivedOnA).toBe('Cross-instance Redis cheer!');

    clientOnA.close();
    clientOnB.close();
  });
});
