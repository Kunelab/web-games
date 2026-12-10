import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { db } from '../db/index.js';
import { ANSWERS, createGroupsService } from '../services/groups-service.js';
import { idParamSchema } from './schemas.js';

const service = createGroupsService(db);

const groupSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().max(500).default('')
});

const activitySchema = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().max(2000).default(''),
  place: z.string().max(120).default(''),
  /** Instants, as `Date.parse` reads them; the browser sends its own offset or Z. */
  startsAt: z.string().min(1).max(40),
  endsAt: z.string().min(1).max(40),
  mediaUrl: z.string().max(1000).default(''),
  maxPlaces: z.number().int().min(1).max(500).nullable().default(null)
});

const memberParams = z.object({ id: z.coerce.number().int().positive(), userId: z.coerce.number().int().positive() });

/**
 * Friends, groups and their activities. See `groups-service`.
 *
 * Signed in, always, and every check past that is the service's. A refusal is
 * a `GroupsError`, whose status the app's error handler sends with its code as
 * the message, `{ message: 'full' }`, for the page to put in its reader's words.
 */
const groupsRoutes: FastifyPluginAsyncZod = async (app) => {
  const auth = { preHandler: app.requireAuth };

  app.get('/social', auth, async (request) => ({
    ...service.summary(request.currentUser),
    superAdmin: request.currentUser.role === 'super-admin'
  }));

  /* --------------------------------------------------------------- friends */

  app.get('/friends', auth, async (request) => service.friends(request.currentUser));

  app.get(
    '/friends/search',
    { ...auth, schema: { querystring: z.object({ q: z.string().max(60).default('') }) } },
    async (request) => service.searchPeople(request.currentUser, request.query.q)
  );

  app.post(
    '/friends',
    { ...auth, schema: { body: z.object({ login: z.string().trim().min(1).max(60) }) } },
    async (request) => service.askFriend(request.currentUser, request.body.login)
  );

  app.post('/friends/:id/accept', { ...auth, schema: { params: idParamSchema } }, async (request, reply) => {
    service.acceptFriend(request.currentUser, request.params.id);
    return reply.code(204).send();
  });

  app.delete('/friends/:id', { ...auth, schema: { params: idParamSchema } }, async (request, reply) => {
    service.dropFriend(request.currentUser, request.params.id);
    return reply.code(204).send();
  });

  /* ---------------------------------------------------------------- groups */

  app.get('/groups', auth, async (request) => service.listGroups(request.currentUser));

  app.post('/groups', { ...auth, schema: { body: groupSchema } }, async (request, reply) =>
    reply.code(201).send(service.createGroup(request.currentUser, request.body))
  );

  app.get('/groups/:id', { ...auth, schema: { params: idParamSchema } }, async (request) =>
    service.getGroup(request.currentUser, request.params.id)
  );

  app.patch(
    '/groups/:id',
    { ...auth, schema: { params: idParamSchema, body: groupSchema.partial() } },
    async (request, reply) => {
      service.updateGroup(request.currentUser, request.params.id, request.body);
      return reply.code(204).send();
    }
  );

  app.delete('/groups/:id', { ...auth, schema: { params: idParamSchema } }, async (request, reply) => {
    service.deleteGroup(request.currentUser, request.params.id);
    return reply.code(204).send();
  });

  app.post(
    '/groups/:id/members',
    { ...auth, schema: { params: idParamSchema, body: z.object({ userId: z.number().int().positive() }) } },
    async (request) => service.addMember(request.currentUser, request.params.id, request.body.userId)
  );

  app.delete('/groups/:id/members/:userId', { ...auth, schema: { params: memberParams } }, async (request, reply) => {
    service.removeMember(request.currentUser, request.params.id, request.params.userId);
    return reply.code(204).send();
  });

  /* ------------------------------------------------------------ activities */

  app.get('/activities', auth, async (request) => service.agenda(request.currentUser));

  app.post(
    '/groups/:id/activities',
    { ...auth, schema: { params: idParamSchema, body: activitySchema } },
    async (request, reply) =>
      reply.code(201).send(service.createActivity(request.currentUser, request.params.id, request.body))
  );

  app.get('/activities/:id', { ...auth, schema: { params: idParamSchema } }, async (request) =>
    service.getActivity(request.currentUser, request.params.id)
  );

  app.put('/activities/:id', { ...auth, schema: { params: idParamSchema, body: activitySchema } }, async (request) =>
    service.updateActivity(request.currentUser, request.params.id, request.body)
  );

  app.delete('/activities/:id', { ...auth, schema: { params: idParamSchema } }, async (request, reply) => {
    service.deleteActivity(request.currentUser, request.params.id);
    return reply.code(204).send();
  });

  app.put(
    '/activities/:id/answer',
    { ...auth, schema: { params: idParamSchema, body: z.object({ answer: z.enum(ANSWERS).nullable() }) } },
    async (request) => service.answer(request.currentUser, request.params.id, request.body.answer)
  );

  /* ---------------------------------------------------------------- access */

  const superAdmin = { preHandler: app.requireSuperAdmin };

  app.get('/groups-access', superAdmin, async () => service.grantees());

  app.put(
    '/groups-access',
    { ...superAdmin, schema: { body: z.object({ login: z.string().trim().min(1).max(60), granted: z.boolean() }) } },
    async (request) => service.setAccess(request.body.login, request.body.granted)
  );
};

export default groupsRoutes;
