/** Investigation workspace (admin only): overview, unified queue, transaction intelligence, comparison. See services/workspaceService.js. */
const express = require('express');
const { z } = require('zod');
const router = express.Router();
const service = require('../services/workspaceService');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { validate } = require('../middleware/validate');
const { audit } = require('../middleware/auditLog');

router.use(authMiddleware, adminMiddleware);

const idParams = z.object({ id: z.coerce.number().int().positive() });
const queueQuery = z.object({
  priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
  status: z.string().trim().min(1).max(30).optional(),
  type: z.enum(['case', 'alert']).optional(),
  assignee: z.enum(['unassigned']).optional(),
  mine: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const compareQuery = z.object({
  ids: z.string().regex(/^\d+(,\d+){1,3}$/, 'Provide 2 to 4 transaction ids separated by commas').transform((s) => s.split(',').map(Number))
    .refine((a) => new Set(a).size === a.length, 'Transaction ids must be distinct'),
});

router.get('/overview', asyncHandler(async (req, res) => {
  res.json(await service.overview({ userId: req.user.id }));
}));

router.get('/queue', validate({ query: queueQuery }), asyncHandler(async (req, res) => {
  res.json(await service.queue({ ...req.query, userId: req.user.id }));
}));

const linksQuery = z.object({
  ids: z.string().regex(/^\d+(,\d+){0,99}$/, 'Provide up to 100 transaction ids separated by commas').transform((v) => [...new Set(v.split(',').map(Number))]),
});
router.get('/transactions/links', validate({ query: linksQuery }), asyncHandler(async (req, res) => {
  res.json({ links: await service.transactionLinks(req.query.ids) });
}));

// Registered before /transactions/:id/... so "compare" is never read as an id.
router.get('/transactions/compare', validate({ query: compareQuery }), asyncHandler(async (req, res) => {
  const result = await service.compare(req.query.ids);
  if (result.missing) throw AppError.notFound(`Transaction ${result.missing} not found`);
  audit({ req, userId: req.user.id, username: req.user.username, action: 'workspace.transactions_compared', targetType: 'transaction', targetId: req.query.ids[0], outcome: 'success', details: { ids: req.query.ids } });
  res.json(result);
}));

router.get('/transactions/:id/intelligence', validate({ params: idParams }), asyncHandler(async (req, res) => {
  const view = await service.transactionIntelligence(req.params.id);
  if (!view) throw AppError.notFound('Transaction not found');
  audit({ req, userId: req.user.id, username: req.user.username, action: 'workspace.transaction_viewed', targetType: 'transaction', targetId: view.transaction.id, outcome: 'success' });
  res.json(view);
}));

module.exports = router;
