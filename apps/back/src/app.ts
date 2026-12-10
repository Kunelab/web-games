import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import session from '@fastify/session';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import type { LobbyGame } from 'lobby-core';

import { mediaMigration } from './db/index.js';
import { SqliteSessionStore } from './db/session-store.js';
import { allowedOrigins, env, isProduction, packageRoot } from './env.js';
import { GameManager } from './game/manager.js';
import { MafiaManager } from './mafia/manager.js';
import authPlugin from './plugins/auth.js';
import { QuickplayManager } from './quickplay/manager.js';
import { registerRealtime } from './realtime/index.js';
import adminDbRoutes from './routes/admin-db.js';
import bugRoutes from './routes/bugs.js';
import groupsRoutes from './routes/groups.js';
import lobbyRoutes from './routes/lobbies.js';
import lockerRoutes from './routes/locker.js';
import mafiaRoutes from './routes/mafia.js';
import blindtestRoutes from './routes/blindtest.js';
import mediaRoutes from './routes/media.js';
import playRoutes from './routes/play.js';
import playlistRoutes from './routes/playlists.js';
import userRoutes from './routes/user.js';
import zombieRoutes from './routes/zombie.js';
import { createLobbyService } from './services/lobby-service.js';
import { CodeRegistry } from './tables/codes.js';
import type { Tables } from './tables/host.js';
import { CzManager } from './zombie/manager.js';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Where the built frontend lives.
 *
 * `FRONT_DIR` is resolved against the directory holding this package, which in the
 * workspace is `apps/`, so the frontend is `FRONT_DIR=front` with
 * `FRONT_DIR_BUILD=dist`. The pair is kept rather than collapsed into one path
 * because that is what the existing deployment sets.
 */
function resolveFrontendDir(): string | null {
  if (!env.FRONT_DIR || !env.FRONT_DIR_BUILD) {
    return null;
  }

  const candidate = resolve(packageRoot, '..', env.FRONT_DIR, env.FRONT_DIR_BUILD);
  return existsSync(join(candidate, 'index.html')) ? candidate : null;
}

/**
 * Quiet under test, so the smoke run's own output is what you read rather than a
 * request log per check. DEBUG=true still wins, for the run where the request log
 * is exactly what you need.
 */
function logLevel(): string {
  if (env.DEBUG) return 'debug';
  return env.NODE_ENV === 'test' ? 'warn' : 'info';
}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: isProduction
      ? { level: logLevel() }
      : {
          level: logLevel(),
          transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } }
        },
    // Behind nginx on the Kune box, so trust its forwarding headers.
    trustProxy: isProduction
  }).withTypeProvider<ZodTypeProvider>();

  // Route schemas are Zod, not JSON Schema.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(sensible);

  /**
   * Responses compressed here rather than left to the proxy in front.
   *
   * The Kune box's Apache gzips by content type, and its list is the stock
   * one: HTML, CSS and JavaScript, not `application/json`. So every API
   * response went out raw, the shared catalogue's megabytes included, while
   * the page around them was compressed. Doing it in the app makes it true
   * wherever the image runs, and a proxy leaves a response that already says
   * how it is encoded alone.
   *
   * Brotli first, gzip for anything that does not ask for it. Brotli at the
   * plugin's quality 4, not the maximum: these are compressed per request,
   * and 11 costs many times the CPU for a few percent. Registered before the
   * routes, which is when the plugin attaches itself to them, and so before
   * the static frontend as well.
   */
  await app.register(compress, { encodings: ['br', 'gzip'] });

  app.log.info({ allowedOrigins }, 'CORS allow-list');

  /**
   * Said at boot rather than left in a `.env` nobody re-reads, because this one
   * turns "forgot my password" into "take over any account whose e-mail address
   * you can name". A deployment that has it on by accident should be told so
   * every time it starts, not the once somebody set it.
   */
  if (env.PASSWORD_RESET_ECHO) {
    app.log.warn(
      'PASSWORD_RESET_ECHO is on: reset links are returned to the caller. Development only: turn it off on anything reachable.'
    );
  }

  await app.register(cors, {
    origin: allowedOrigins,
    credentials: true,
    /**
     * Spelled out because the default is the three safelisted methods, and a
     * method missing from the preflight response is a method the browser refuses
     * to send: editing a playlist (PATCH) and deleting one (DELETE) both failed
     * with a CORS error while the same requests worked from curl, which does not
     * preflight. Anything the API answers has to be listed here.
     */
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']
  });

  /**
   * Registered but not applied globally.
   *
   * A blanket limit would be aimed at the wrong traffic. The asset proxy is the
   * busiest route by a wide margin — a forty-cell panel is forty requests per
   * phone, arriving within a second or two of each other — and throttling it
   * breaks the game it is serving. Guessing passwords is the thing worth
   * rationing, so the limits live on those two routes and nowhere else.
   */
  await app.register(rateLimit, { global: false });

  const sessionStore = new SqliteSessionStore(SESSION_TTL_MS);
  sessionStore.startSweeping();

  await app.register(cookie, { secret: env.SECRET });
  await app.register(session, {
    secret: env.SECRET,
    store: sessionStore,
    cookieName: 'kune.sid',
    saveUninitialized: false,
    rolling: true,
    cookie: {
      path: '/',
      httpOnly: true,
      // Deriving this from the frontend protocol rather than NODE_ENV: a secure
      // cookie over plain http is simply never sent, which would lock out the
      // LAN deployment.
      secure: env.FRONT_PROTOCOL === 'https',
      sameSite: 'lax',
      maxAge: SESSION_TTL_MS
    }
  });

  await app.register(authPlugin);

  // Exposed so the socket layer can resolve the account behind a handshake
  // cookie; see realtime/account.ts.
  app.decorate('sessions', sessionStore);

  /** One namespace of join codes for every room in the house, whatever the game. */
  const codes = new CodeRegistry();

  const games = new GameManager(app.log, { codes });
  app.decorate('games', games);

  const cz = new CzManager(app.log, { codes });
  app.decorate('cz', cz);

  const mafia = new MafiaManager(app.log, { codes });
  app.decorate('mafia', mafia);

  /** Each game's tables under its name, for whatever knows a room's game and nothing else about it. */
  const tables: Record<LobbyGame, Tables> = { quiz: games.tables, coronaz: cz.tables, mafia: mafia.tables };

  const quick = new QuickplayManager(app.log, { games, cz, mafia, tables, codes });
  app.decorate('quick', quick);

  app.decorate('lobbies', createLobbyService({ tables, quick }));

  await app.register(
    async (api) => {
      await api.register(userRoutes);
      await api.register(mediaRoutes);
      await api.register(blindtestRoutes);
      await api.register(playlistRoutes);
      await api.register(playRoutes);
      await api.register(zombieRoutes);
      await api.register(mafiaRoutes);
      await api.register(lobbyRoutes);
      await api.register(lockerRoutes);
      await api.register(bugRoutes);
      await api.register(groupsRoutes);
      await api.register(adminDbRoutes);
    },
    { prefix: '/api' }
  );

  const frontendDir = resolveFrontendDir();
  if (frontendDir) {
    app.log.info({ frontendDir }, 'serving frontend build');
    await app.register(fastifyStatic, { root: frontendDir, wildcard: false });
  }

  // SPA fallback. API paths must keep returning JSON 404s rather than HTML,
  // otherwise a typo'd endpoint looks like a successful page load to the client.
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api') || !frontendDir) {
      return reply.code(404).send({ message: 'Not found' });
    }
    return reply.sendFile('index.html');
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode = error.statusCode ?? 500;

    if (error.validation) {
      request.log.info({ err: error, url: request.url }, 'request failed validation');
      return reply.code(400).send({
        message: 'Invalid request',
        details: error.validation
      });
    }

    if (statusCode >= 500) {
      request.log.error({ err: error, url: request.url }, 'request failed');
      // Never leak an internal message or stack to the client.
      return reply.code(statusCode).send({ message: 'Internal Server Error' });
    }

    request.log.info({ err: error, url: request.url }, 'request rejected');
    return reply.code(statusCode).send({ message: error.message });
  });

  app.decorate('io', registerRealtime(app, games, cz, mafia, quick));

  if (mediaMigration.ran && (mediaMigration.videos > 0 || mediaMigration.images > 0)) {
    app.log.info(
      {
        videos: mediaMigration.videos,
        images: mediaMigration.images,
        playlistItems: mediaMigration.playlistItems,
        incomplete: mediaMigration.incomplete.length
      },
      'migrated legacy Videos/Images into Media'
    );

    for (const entry of mediaMigration.incomplete) {
      app.log.warn({ mediaId: entry.mediaId, title: entry.title }, `média incomplet : ${entry.reason}`);
    }
  }

  app.addHook('onReady', async () => {
    const restored = await games.tables.restore();
    if (restored > 0) {
      app.log.info({ restored }, 'restored games in progress');
    }
    games.tables.start();

    const raids = await cz.tables.restore();
    if (raids > 0) {
      app.log.info({ restored: raids }, 'restored CoronaZ raids in progress');
    }
    cz.tables.start();

    const towns = await mafia.tables.restore();
    if (towns > 0) {
      app.log.info({ restored: towns }, 'restored Mafia tables in progress');
    }
    mafia.tables.start();

    // No restore: a quick room is a decision in progress, not a game. See the manager.
    quick.start();
  });

  app.addHook('onClose', async () => {
    sessionStore.stopSweeping();
    games.tables.stop();
    cz.tables.stop();
    // Mafia's own, because its bots keep clocks of their own as well.
    mafia.stopSweeping();
    quick.stop();
    await app.io.close();
  });

  return app;
}
