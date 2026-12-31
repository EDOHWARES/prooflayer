import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';

// Simple in-memory sliding window rate limiter for auth & scan submission abuse protection
const requestBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const isSensitive =
    req.path.startsWith('/api/auth/login') ||
    req.path.startsWith('/api/auth/register') ||
    req.path.startsWith('/api/scans');
  if (!isSensitive) return next();

  const key = `${req.ip ?? 'unknown'}:${req.path}`;
  const now = Date.now();
  const limit = req.path.startsWith('/api/auth') ? 30 : 60;
  const windowMs = 60_000;

  const entry = requestBuckets.get(key);
  if (!entry || entry.resetAt < now) {
    requestBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return next();
  }

  entry.count += 1;
  if (entry.count > limit) {
    res.status(429).json({ message: 'Too many requests. Please slow down and retry shortly.' });
    return;
  }
  next();
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.use(helmet());
  app.use(cookieParser());
  app.use(rateLimitMiddleware);

  const allowedOrigins = (process.env.APP_URL ?? 'http://localhost:3100')
    .split(',')
    .map((o) => o.trim());

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by Prooflayer CORS policy'));
      }
    },
    credentials: true,
  });

  const port = Number(process.env.API_PORT ?? 4100);
  const host = process.env.API_HOST ?? '0.0.0.0';
  await app.listen(port, host);
  console.log(`Prooflayer API listening on http://${host}:${port}`);
}

bootstrap();

