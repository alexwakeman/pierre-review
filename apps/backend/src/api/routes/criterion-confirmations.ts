import type { FastifyInstance } from 'fastify';
import { CRITERION_CONFIRMATION_REF_MAX, type ConfirmCriterionBody } from '@pierre-review/shared';
import {
  confirmCriterion,
  listCriterionConfirmations,
  withdrawCriterionConfirmation,
} from '../../db/criterion-confirmations.js';
import { accountIdOf } from '../plugins/auth.js';

// "CONFIRMED BY HAND" on an acceptance criterion (docs/API.md § Criterion confirmations; db/criterion-
// confirmations.ts). Addressed by a STORY CHECK RUN id (another account's run → 404). DB only: no model, no
// GitHub, no tracker — the `ticket-reviews` family's `read` tier (rate-limit.ts). Registered UNCONDITIONALLY
// (a stored statement is readable with AI off).
//
//   GET    /api/ticket-reviews/:id/confirmations                    the run's (workspace, ticket) confirmations
//   POST   /api/ticket-reviews/:id/confirmations  { ref }           confirm that run's "Can't tell" criterion
//   DELETE /api/ticket-reviews/:id/confirmations/:confirmationId    withdraw one

const idParam = { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } } as const;
const pairParam = {
  type: 'object',
  required: ['id', 'confirmationId'],
  properties: { id: { type: 'integer', minimum: 1 }, confirmationId: { type: 'integer', minimum: 1 } },
} as const;
const confirmBody = {
  type: 'object',
  required: ['ref'],
  additionalProperties: false,
  properties: { ref: { type: 'string', minLength: 1, maxLength: CRITERION_CONFIRMATION_REF_MAX } },
} as const;

const NOT_FOUND = { error: 'NotFound', message: 'No such story check' } as const;

export async function criterionConfirmationRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/ticket-reviews/:id/confirmations', { schema: { params: idParam } }, async (req, reply) => {
    const { id } = req.params as { id: number };
    const out = await listCriterionConfirmations(accountIdOf(req), id);
    if (out == null) return reply.code(404).send(NOT_FOUND);
    return out;
  });

  app.post('/api/ticket-reviews/:id/confirmations', { schema: { params: idParam, body: confirmBody } }, async (req, reply) => {
    const { id } = req.params as { id: number };
    const { ref } = req.body as ConfirmCriterionBody;
    const out = await confirmCriterion(accountIdOf(req), id, ref);
    if (out.kind === 'not_found') return reply.code(404).send(NOT_FOUND);
    if (out.kind === 'not_offered') {
      return reply
        .code(409)
        .send({ error: 'NotOffered', message: 'Only a criterion the check could not judge can be confirmed by hand.' });
    }
    return out.body;
  });

  app.delete('/api/ticket-reviews/:id/confirmations/:confirmationId', { schema: { params: pairParam } }, async (req, reply) => {
    const { id, confirmationId } = req.params as { id: number; confirmationId: number };
    const out = await withdrawCriterionConfirmation(accountIdOf(req), id, confirmationId);
    if (out == null) return reply.code(404).send({ error: 'NotFound', message: 'No such confirmation' });
    return out;
  });
}
