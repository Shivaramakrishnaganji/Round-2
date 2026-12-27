import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { DataStore } from '../db/types.js';
import type { BallRecord, MatchSnapshot, RealtimeEvent } from '../types.js';
import type { PubSubBus } from './pubsub.js';

interface ClientConnection {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  buffer: RealtimeEvent[];
  lastDeliveredSeq: number;
  isAlive: boolean;
}

export interface SnapshotLoader {
  getMatchSnapshot(matchId: string): Promise<MatchSnapshot | null>;
}

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<ClientConnection>>();
  private readonly store: DataStore;
  private readonly pubsub: PubSubBus;
  private readonly snapshotLoader: SnapshotLoader;
  private readonly unsubscribePubSub: () => void;
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly cachedSnapshots = new Map<string, { json: string; seq: number; ts: number }>();
  private readonly inflightSnapshotFrames = new Map<
    string,
    Promise<{ json: string; seq: number } | null>
  >();

  constructor(
    httpServer: HttpServer,
    store: DataStore,
    pubsub: PubSubBus,
    snapshotLoader: SnapshotLoader
  ) {
    this.store = store;
    this.pubsub = pubsub;
    this.snapshotLoader = snapshotLoader;

    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

    httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.handleConnection(ws, url).catch(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1011, 'Initialization error');
          }
        });
      });
    });

    this.unsubscribePubSub = this.pubsub.subscribe((event) => {
      this.fanOutEvent(event);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          if (!client.isAlive) {
            client.ws.terminate();
            room.delete(client);
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25000);
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.unsubscribePubSub();
    for (const room of this.rooms.values()) {
      for (const client of room) {
        client.ws.close(1001, 'Server shutting down');
      }
      room.clear();
    }
    this.rooms.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  private addToRoom(client: ClientConnection): void {
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  private removeFromRoom(client: ClientConnection): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      this.rooms.delete(client.matchId);
    }
  }

  private safeSend(ws: WebSocket, payload: string): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }

  private async getCachedSnapshotFrame(
    matchId: string
  ): Promise<{ json: string; seq: number } | null> {
    const cached = this.cachedSnapshots.get(matchId);
    if (cached && Date.now() - cached.ts < 3000) {
      return cached;
    }

    const inflight = this.inflightSnapshotFrames.get(matchId);
    if (inflight) return inflight;

    const task = (async () => {
      const [snapshot, recentChat] = await Promise.all([
        this.snapshotLoader.getMatchSnapshot(matchId),
        this.store.getRecentChat(matchId, 40),
      ]);
      if (!snapshot) return null;
      const json = JSON.stringify({
        type: 'snapshot',
        matchId,
        match: snapshot,
        chat: recentChat,
      });
      const entry = { json, seq: snapshot.lastSeq, ts: Date.now() };
      this.cachedSnapshots.set(matchId, entry);
      return entry;
    })().finally(() => {
      this.inflightSnapshotFrames.delete(matchId);
    });

    this.inflightSnapshotFrames.set(matchId, task);
    return task;
  }

  private async handleConnection(ws: WebSocket, url: URL): Promise<void> {
    const matchId = (url.searchParams.get('matchId') || 'demo').trim();
    const sinceRaw = url.searchParams.get('since');
    const hasSince = sinceRaw !== null && sinceRaw !== '';
    const parsedSince = hasSince ? Number(sinceRaw) : null;
    const sinceSeq =
      parsedSince !== null && Number.isFinite(parsedSince) && parsedSince >= 0
        ? Math.floor(parsedSince)
        : null;

    const initialFrame = await this.getCachedSnapshotFrame(matchId);
    if (!initialFrame) {
      this.safeSend(
        ws,
        JSON.stringify({ type: 'error', message: `Match "${matchId}" not found.` })
      );
      ws.close(1008, 'Match not found');
      return;
    }

    // Register immediately in replaying mode BEFORE reading DB so zero live balls are lost
    const client: ClientConnection = {
      ws,
      matchId,
      replaying: true,
      buffer: [],
      lastDeliveredSeq: sinceSeq !== null ? sinceSeq : initialFrame.seq,
      isAlive: true,
    };

    this.addToRoom(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      this.removeFromRoom(client);
    });

    ws.on('error', () => {
      this.removeFromRoom(client);
    });

    try {
      if (sinceSeq !== null) {
        // Replay every missed ball strictly in seq order BEFORE draining live buffer
        const missedBalls: BallRecord[] = await this.store.getBallsSince(matchId, sinceSeq);
        for (const ball of missedBalls) {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (ball.seq > client.lastDeliveredSeq) {
            this.safeSend(
              ws,
              JSON.stringify({
                type: 'ball',
                seq: ball.seq,
                matchId,
                ball,
                replay: true,
              })
            );
            client.lastDeliveredSeq = ball.seq;
          }
        }
      }

      const freshFrame = (await this.getCachedSnapshotFrame(matchId)) || initialFrame;
      this.safeSend(ws, freshFrame.json);

      // Drain buffered live events that occurred during DB replay without duplicates
      client.buffer.sort((a, b) => {
        const seqA = a.type === 'ball' ? a.seq : Number.MAX_SAFE_INTEGER;
        const seqB = b.type === 'ball' ? b.seq : Number.MAX_SAFE_INTEGER;
        return seqA - seqB;
      });

      for (const buffered of client.buffer) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (buffered.type === 'ball') {
          if (buffered.seq > client.lastDeliveredSeq) {
            this.safeSend(ws, JSON.stringify(buffered));
            client.lastDeliveredSeq = buffered.seq;
          }
        } else {
          this.safeSend(ws, JSON.stringify(buffered));
        }
      }
      client.buffer = [];
      client.replaying = false;
    } catch {
      this.removeFromRoom(client);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Replay failed');
      }
    }
  }

  private fanOutEvent(event: RealtimeEvent): void {
    if (
      event.type === 'ball' ||
      event.type === 'chat' ||
      event.type === 'match_state' ||
      event.type === 'innings_summary' ||
      event.type === 'commentary_update'
    ) {
      this.cachedSnapshots.delete(event.matchId);
    }

    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) return;

    // Serialize once for all connected clients in the room; trim redundant arrays on ball frames
    let serialized: string;
    if (event.type === 'ball') {
      const compactMatch = {
        ...event.match,
        recentBalls: [],
        teamA: { ...event.match.teamA, players: [], bowlers: [] },
        teamB: { ...event.match.teamB, players: [], bowlers: [] },
      };
      serialized = JSON.stringify({ ...event, match: compactMatch });
    } else {
      serialized = JSON.stringify(event);
    }

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        client.buffer.push(event);
        continue;
      }

      if (event.type === 'ball') {
        if (event.seq <= client.lastDeliveredSeq) continue;
        client.lastDeliveredSeq = event.seq;
      }

      client.ws.send(serialized);
    }
  }
}
