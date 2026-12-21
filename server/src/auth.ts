import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role },
    config.jwtSecret,
    { expiresIn: '7d' }
  );
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as {
      sub: string;
      email: string;
      name: string;
      role: UserRole;
    };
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

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization header' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }
  req.user = user;
  next();
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin role required' });
    return;
  }
  next();
}

export function signupUser(
  db: DatabaseSync,
  email: string,
  password: string,
  name: string
): { token: string; user: AuthUser } | { error: string; status: number } {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    return { error: 'Valid email is required', status: 400 };
  }
  if (!password || password.length < 6) {
    return { error: 'Password must be at least 6 characters', status: 400 };
  }
  if (!name || !name.trim()) {
    return { error: 'Name is required', status: 400 };
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    return { error: 'Email already registered', status: 409 };
  }

  const id = crypto.randomUUID();
  const passwordHash = bcrypt.hashSync(password, 10);
  const role: UserRole = 'fan'; // Server enforces 'fan' role on public signup
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, normalizedEmail, passwordHash, name.trim(), role, now);

  const user: AuthUser = { id, email: normalizedEmail, name: name.trim(), role };
  return { token: signToken(user), user };
}

export function loginUser(
  db: DatabaseSync,
  email: string,
  password: string
): { token: string; user: AuthUser } | { error: string; status: number } {
  const normalizedEmail = (email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) {
    return { error: 'Email and password are required', status: 400 };
  }

  const row = db
    .prepare('SELECT id, email, password_hash, name, role FROM users WHERE email = ?')
    .get(normalizedEmail) as
    | { id: string; email: string; password_hash: string; name: string; role: UserRole }
    | undefined;

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    return { error: 'Invalid email or password', status: 401 };
  }

  const user: AuthUser = {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
  return { token: signToken(user), user };
}
