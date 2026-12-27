import compression from 'compression';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http, { type Server as HttpServer } from 'node:http';
import path from 'node:path';
import { z } from 'zod';
import { createAuthMiddleware, hashPassword, seedDefaultUsers, signToken, verifyPassword } from './auth.js';
import type { AppConfig } from './config.js';
import { ConflictError, createDataStore, type DataStore, NotFoundError } from './db/index.js';
import { PubSubBus } from './realtime/pubsub.js';
import { WsHub } from './realtime/wsHub.js';
import { AiService } from './services/aiService.js';
import { LlmClient } from './services/llmClient.js';
import { MatchService } from './services/matchService.js';
import { PushService } from './services/pushService.js';
import { SlidingWindowRateLimiter } from './services/rateLimiter.js';

const signupSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const predictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

const chatSchema = z.object({
  text: z.string().trim().min(1).max(300),
});

const askSchema = z.object({
  question: z.string().trim().min(1).max(300),
});

const simulateSchema = z
  .object({
    action: z.enum(['ball', 'over', 'start', 'pause', 'reset']).optional(),
    runs: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(6).optional(),
    extraType: z.enum(['wide', 'noball', 'bye', 'legbye']).nullable().optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.enum(['bowled', 'caught', 'lbw', 'run out', 'stumped']).nullable().optional(),
    fielder: z.string().max(80).nullable().optional(),
  })
  .optional();

const pushSubscribeSchema = z.object({
  matchId: z.string().trim().min(1).max(64).default('demo'),
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  }),
});

export interface AppRuntime {
  app: Express;
  httpServer: HttpServer;
  store: DataStore;
  pubsub: PubSubBus;
  wsHub: WsHub;
  matchService: MatchService;
  aiService: AiService;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export async function createAppRuntime(config: AppConfig): Promise<AppRuntime> {
  const store = await createDataStore(config);
  await store.init();
  await store.ensureDemoMatch(config.demoOversLimit);
  await seedDefaultUsers(store, config);

  const pubsub = new PubSubBus(config.redisUrl, config.instanceId);
  await pubsub.init();

  const llmClient = new LlmClient(config);
  const aiService = new AiService(llmClient);
  const pushService = new PushService(config, store);
  const matchService = new MatchService(store, pubsub, aiService, pushService, config);
  const chatRateLimiter = new SlidingWindowRateLimiter(5, 10_000, pubsub.cmdClient);
  const auth = createAuthMiddleware(config, store);

  const app = express();
  app.set('trust proxy', 1);
  const corsOrigins = (process.env.CORS_ORIGIN || '').trim();
  app.use(
    cors({
      origin: corsOrigins
        ? corsOrigins.split(',').map((o) => o.trim()).filter(Boolean)
        : true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );
  app.use(compression());
  app.use(express.json({ limit: '256kb' }));

  const httpServer = http.createServer(app);
  const wsHub = new WsHub(httpServer, store, pubsub, matchService);

  // Health Check
  app.get('/api/health', async (_req: Request, res: Response) => {
    const [dbOk, redisOk] = await Promise.all([
      store.ping().catch(() => false),
      pubsub.ping().catch(() => false),
    ]);
    if (!dbOk) {
      res.status(503).json({ status: 'degraded', db: store.kind });
      return;
    }
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      db: store.kind,
      pubsub: pubsub.mode,
      redisOk,
      aiProvider: aiService.providerName,
      wsClients: wsHub.getConnectedCount(),
    });
  });

  // Auth Routes (M1)
  app.post('/api/auth/signup', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid signup payload',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      // Security: public signup ALWAYS assigns role 'fan', ignoring any client-supplied role
      const userRecord = await store.createUser({
        email: parsed.data.email,
        name: parsed.data.name,
        passwordHash,
        role: 'fan',
      });

      const user = {
        id: userRecord.id,
        email: userRecord.email,
        name: userRecord.name,
        role: userRecord.role,
      };
      const token = signToken(user, config);
      res.status(201).json({ token, user });
    } catch (err) {
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const userRecord = await store.findUserByEmail(parsed.data.email);
      if (!userRecord) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const valid = await verifyPassword(parsed.data.password, userRecord.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const user = {
        id: userRecord.id,
        email: userRecord.email,
        name: userRecord.name,
        role: userRecord.role,
      };
      const token = signToken(user, config);
      res.json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', auth.requireAuth, (req: Request, res: Response) => {
    res.json({ user: req.user });
  });

  // Match & Feed Routes (M2 / M3)
  app.get('/api/matches', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const matches = await matchService.listMatchSnapshots();
      res.json({ matches });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/matches/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id);
      const snapshot = await matchService.getMatchSnapshot(matchId);
      if (!snapshot) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      res.json({ match: snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/matches/:id/balls', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const sinceParam = req.query.since;
      let sinceSeq = 0;
      if (sinceParam !== undefined && sinceParam !== '') {
        const parsed = Number(sinceParam);
        if (!Number.isInteger(parsed) || parsed < 0) {
          res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer.' });
          return;
        }
        sinceSeq = parsed;
      }

      const balls = await store.getBallsSince(matchId, sinceSeq);
      res.json({ balls });
    } catch (err) {
      next(err);
    }
  });

  // Predictions & Leaderboard (M4)
  app.post(
    '/api/matches/:id/predictions',
    auth.requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = String(req.params.id);
        const parsed = predictionSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: 'Invalid prediction payload. Expected { innings: 1|2, over: number, bucket: "0-5"|"6-10"|"11+" }.',
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        const snapshot = await matchService.getMatchSnapshot(matchId);
        if (!snapshot) {
          res.status(404).json({ error: 'Match not found.' });
          return;
        }

        const { innings, over, bucket } = parsed.data;
        if (over > snapshot.oversLimit) {
          res.status(400).json({
            error: `Over ${over} exceeds match overs limit (${snapshot.oversLimit}).`,
          });
          return;
        }

        if (snapshot.status === 'completed') {
          res.status(409).json({ error: 'Match is already completed; predictions are closed.' });
          return;
        }

        if (innings < snapshot.currentInnings) {
          res.status(409).json({ error: `Innings ${innings} has finished; predictions are locked.` });
          return;
        }

        const targetInnings = snapshot.inningsData[innings];
        if (targetInnings && (targetInnings.completed || over <= targetInnings.startedOver)) {
          res.status(409).json({
            error: `Over ${over} of Innings ${innings} has already started; predictions are locked.`,
          });
          return;
        }

        const prediction = await store.createPrediction({
          matchId,
          edition: snapshot.edition,
          userId: req.user!.id,
          userName: req.user!.name,
          innings,
          over,
          bucket,
        });

        res.status(201).json({ prediction });
      } catch (err) {
        if (err instanceof ConflictError) {
          res.status(409).json({ error: err.message });
          return;
        }
        next(err);
      }
    }
  );

  app.get(
    '/api/matches/:id/predictions',
    auth.requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = String(req.params.id);
        const match = await store.getMatch(matchId);
        if (!match) {
          res.status(404).json({ error: 'Match not found.' });
          return;
        }
        const predictions = await store.getUserPredictions(matchId, match.edition, req.user!.id);
        res.json({ predictions });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/matches/:id/leaderboard', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const leaderboard = await store.getLeaderboard(matchId);
      res.json({ leaderboard });
    } catch (err) {
      next(err);
    }
  });

  // Fan Chat (M5)
  app.get('/api/matches/:id/chat', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id);
      const match = await store.getMatch(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const messages = await store.getRecentChat(matchId, 60);
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/matches/:id/chat',
    auth.requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = String(req.params.id);
        const match = await store.getMatch(matchId);
        if (!match) {
          res.status(404).json({ error: 'Match not found.' });
          return;
        }

        const parsed = chatSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Chat message text must be 1 to 300 characters.' });
          return;
        }

        // Enforce 5 messages per 10 seconds rate limit BEFORE moderation
        const rl = await chatRateLimiter.consume(`chat:${req.user!.id}`);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
          res.status(429).json({
            error: 'Rate limit exceeded. Maximum 5 messages per 10 seconds.',
            retryAfterMs: rl.retryAfterMs,
          });
          return;
        }

        // AI Moderation blocking abuse with HTTP 422
        const moderation = await aiService.moderateChatMessage(parsed.data.text);
        if (!moderation.allowed) {
          await chatRateLimiter.release(`chat:${req.user!.id}`, rl.token);
          res.status(422).json({
            error: moderation.reason || 'Message blocked by AI moderation.',
          });
          return;
        }

        const message = await store.createChatMessage({
          matchId,
          userId: req.user!.id,
          userName: req.user!.name,
          userRole: req.user!.role,
          text: parsed.data.text,
        });

        await pubsub.publish({
          type: 'chat',
          matchId,
          message,
        });

        res.status(201).json({ message });
      } catch (err) {
        next(err);
      }
    }
  );

  // Ask the Match AI (M6b)
  app.post(
    '/api/matches/:id/ask',
    auth.optionalAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = String(req.params.id);
        const parsed = askSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Please provide a question (1-300 characters).' });
          return;
        }

        const snapshot = await matchService.getMatchSnapshot(matchId);
        if (!snapshot) {
          res.status(404).json({ error: 'Match not found.' });
          return;
        }

        const result = await aiService.answerMatchQuestion(parsed.data.question, snapshot);
        res.json({
          answer: result.answer,
          grounded: result.grounded,
          refused: result.refused,
          source: result.source,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Admin Simulator Control (M1 / Simulator)
  app.post(
    '/api/matches/:id/simulate',
    auth.requireAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = String(req.params.id);
        const match = await store.getMatch(matchId);
        if (!match) {
          res.status(404).json({ error: 'Match not found.' });
          return;
        }

        const parsed = simulateSchema.safeParse(req.body || {});
        if (!parsed.success) {
          res.status(400).json({
            error: 'Invalid simulation parameters.',
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        const payload = parsed.data || {};
        const action = payload.action || 'ball';

        if (action === 'start' || action === 'pause') {
          await store.updateMatch(matchId, { simulatorRunning: action === 'start' });
          const snapshot = await matchService.getMatchSnapshot(matchId);
          if (snapshot) {
            await pubsub.publish({ type: 'match_state', matchId, match: snapshot });
          }
          res.json({ match: snapshot });
          return;
        }

        if (action === 'reset') {
          const snapshot = await matchService.resetMatch(matchId);
          res.json({ match: snapshot });
          return;
        }

        if (action === 'over') {
          const result = await matchService.simulateRestOfOver(matchId);
          res.json(result);
          return;
        }

        const result = await matchService.deliverNextBall(matchId, {
          runs: payload.runs,
          extras: payload.extras,
          extraType: payload.extraType,
          isWicket: payload.isWicket,
          wicketType: payload.wicketType,
          fielder: payload.fielder,
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Push Notification Subscription (Bonus)
  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    res.json({
      webPushEnabled: pushService.isWebPushConfigured(),
      publicKey: pushService.getPublicKey(),
    });
  });

  app.post('/api/push/subscribe', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = pushSubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid push subscription payload.' });
        return;
      }
      await store.savePushSubscription({
        endpoint: parsed.data.subscription.endpoint,
        p256dh: parsed.data.subscription.keys.p256dh,
        auth: parsed.data.subscription.keys.auth,
        matchId: parsed.data.matchId,
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Serve built React PWA in production (single-origin deployment)
  if (fs.existsSync(config.clientDistDir)) {
    app.use(express.static(config.clientDistDir, { index: false }));
    app.get(/^(?!\/api\/|\/ws).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(config.clientDistDir, 'index.html'));
    });
  }

  // Error Handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof ConflictError) {
      res.status(409).json({ error: err.message });
      return;
    }
    console.error('[krikbuzz-error]', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return {
    app,
    httpServer,
    store,
    pubsub,
    wsHub,
    matchService,
    aiService,
    async start(): Promise<void> {
      await new Promise<void>((resolve) => {
        httpServer.listen({ port: config.port, backlog: 4096 }, () => {
          resolve();
        });
      });
      matchService.startDemoSimulator();
    },
    async stop(): Promise<void> {
      matchService.stopDemoSimulator();
      await wsHub.close();
      await pubsub.close();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      await store.close();
    },
  };
}
