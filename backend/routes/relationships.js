/** Relationship & fraud-ring analysis (admin only). See services/relationshipService.js. */
const express = require('express');
const { z } = require('zod');
// audit_logs.target_id is an INTEGER: only numeric node ids (u/t/k) go there. Identifier nodes (IP/device/merchant) are
// recorded by kind only, so a raw IP or merchant name never lands in the audit trail.
const numericId = (id) => (/^[utk](\d+)$/.test(String(id || '')) ? Number(String(id).slice(1)) : undefined);
const nodeKind = (id) => ({ u: 'account', t: 'transaction', k: 'case', i: 'ip', d: 'device', m: 'merchant' }[String(id || '')[0]] || 'unknown');
const router = express.Router();
const rel = require('../services/relationshipService');
const explorer = require('../services/relationshipExplorer');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { validate } = require('../middleware/validate');
const { audit } = require('../middleware/auditLog');

router.use(authMiddleware, adminMiddleware);

const days = z.coerce.number().int().min(1).max(365).optional();
const listQuery = z.object({ days, minScore: z.coerce.number().min(0).max(100).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) });
const idParams = z.object({ id: z.string().regex(/^c\d+$/, 'invalid cluster id') });
const nodeIdRe = /^(u\d+|t\d+|k\d+|[id]:.{1,100}|m:.{1,200})$/;
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2}))?$/, 'invalid date').optional();
const graphQuery = z.object({
  transactionId: z.coerce.number().int().positive().optional(),
  userId: z.coerce.number().int().positive().optional(),
  nodeId: z.string().regex(nodeIdRe, 'invalid node id').optional(),
  depth: z.coerce.number().int().min(1).max(2).default(1),
  types: z.string().max(100).optional(), relTypes: z.string().max(150).optional(),
  minRisk: z.enum(['low', 'medium', 'high']).optional(),
  from: dateStr, to: dateStr,
  caseStatus: z.enum(['open', 'closed', 'none']).optional(),
}).refine((q) => [q.transactionId, q.userId, q.nodeId].filter(Boolean).length === 1, { message: 'Provide exactly one of transactionId, userId or nodeId' });
const nodeQuery = z.object({ id: z.string().regex(nodeIdRe, 'invalid node id') });

router.get('/clusters', validate({ query: listQuery }), asyncHandler(async (req, res) => {
  res.json(await rel.clusters({ days: req.query.days, minScore: req.query.minScore, limit: req.query.limit }));
}));

router.get('/clusters/:id', validate({ params: idParams, query: z.object({ days }) }), asyncHandler(async (req, res) => {
  const c = await rel.clusterById(req.params.id, { days: req.query.days });
  if (!c) throw AppError.notFound('Cluster not found (clusters are recomputed from live data; ids can change when accounts merge or separate)');
  res.json(c);
}));

router.get('/signals', validate({ query: z.object({ days }) }), asyncHandler(async (req, res) => {
  res.json(await rel.accountSignals({ days: req.query.days }));
}));

router.get('/graph', validate({ query: graphQuery }), asyncHandler(async (req, res) => {
  const { transactionId, userId, nodeId, depth, ...filters } = req.query;
  const g = await explorer.explore({ transactionId, userId, nodeId, depth, filters });
  if (!g) throw AppError.notFound('Transaction, account or node not found');
  // looking up an account's network is itself sensitive: leave a trail
  audit({ req, userId: req.user.id, username: req.user.username, action: 'relationships.graph_view', targetType: req.query.transactionId ? 'transaction' : req.query.nodeId ? 'node' : 'user', targetId: req.query.transactionId || req.query.userId || numericId(req.query.nodeId), outcome: 'success', details: { node_kind: req.query.nodeId ? nodeKind(req.query.nodeId) : undefined, depth: req.query.depth, nodes: g.nodes.length, truncated: g.truncated } });
  res.json(g);
}));

router.get('/node', validate({ query: nodeQuery }), asyncHandler(async (req, res) => {
  const d = await explorer.nodeDetails(req.query.id);
  if (!d) throw AppError.notFound('Node not found');
  audit({ req, userId: req.user.id, username: req.user.username, action: 'relationships.node_view', targetType: 'node', targetId: numericId(req.query.id), outcome: 'success', details: { node_kind: nodeKind(req.query.id) } });
  res.json(d);
}));

module.exports = router;
