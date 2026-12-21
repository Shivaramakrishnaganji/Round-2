import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AppConfig } from './config.js';
import type { DataStore } from './db/types.js';
import type { PublicUser, UserRole } from './types.js';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(user: PublicUser, config: AppConfig): string {
  const payload: AuthTokenPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string, config: AppConfig): PublicUser | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as AuthTokenPayload;
    if (!decoded || !decoded.sub || !decoded.email || !decoded.role) return null;
    return {
      id: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function createAuthMiddleware(config: AppConfig, store: DataStore) {
  const resolveUser = async (token: string | null): Promise<PublicUser | null> => {
    if (!token) return null;
    const payload = verifyToken(token, config);
    if (!payload) return null;
    const dbUser = await store.findUserById(payload.id);
    if (!dbUser) return null;
    return {
      id: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role,
    };
  };

  const requireAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const user = await resolveUser(extractBearerToken(req));
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Provide a valid Bearer token.' });
      return;
    }
    req.user = user;
    next();
  };

  const optionalAuth = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const user = await resolveUser(extractBearerToken(req));
    if (user) {
      req.user = user;
    }
    next();
  };

  const requireAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const user = await resolveUser(extractBearerToken(req));
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Admin role required for this action.' });
      return;
    }
    req.user = user;
    next();
  };

  return { requireAuth, optionalAuth, requireAdmin };
}

export async function seedDefaultUsers(store: DataStore, config: AppConfig): Promise<void> {
  const adminHash = await hashPassword(config.demoAdminPassword);
  await store.upsertSeedUser({
    email: config.demoAdminEmail,
    name: 'Match Admin',
    passwordHash: adminHash,
    role: 'admin',
  });

  const fanHash = await hashPassword(config.demoFanPassword);
  await store.upsertSeedUser({
    email: config.demoFanEmail,
    name: 'Demo Fan',
    passwordHash: fanHash,
    role: 'fan',
  });
}
