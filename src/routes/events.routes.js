const router = require('express').Router();
const { authenticate, allowRoles } = require('../middleware/auth');
const asyncHandler = require('../utils/asyncHandler');
const eventService = require('../services/event.service');
const marketplace = require('../services/marketplace.service');
const eventPlan = require('../services/event-plan.service');
const { createRateLimiter } = require('../middleware/security');
const { getConfig } = require('../config/env');

const planLimits = getConfig().ai;
const planDraftLimiter = createRateLimiter({ windowMs: planLimits.rateWindowMs, max: planLimits.rateLimit, key: req => `plan-draft:${req.user.user_id}`,
  message: 'You have filled in a lot of drafts recently. Try again later.' });

router.use(authenticate);
router.get('/', asyncHandler(async (req, res) => res.json(await eventService.list(req.user))));
router.post('/plan-draft', allowRoles('HOST'), planDraftLimiter, asyncHandler(async (req, res) => res.json(await eventPlan.draftEventPlan(req.body.text, new Date(), req.body.today))));
router.post('/', allowRoles('HOST'), asyncHandler(async (req, res) => {
  const event = await eventService.create(req.user.user_id, req.body);
  res.status(201).json({ message: 'Event created', event_id: event.event_id });
}));
router.get('/:id', asyncHandler(async (req, res) => res.json(await eventService.getForUser(req.params.id, req.user))));
router.get('/:id/bookings', asyncHandler(async (req, res) =>
  res.json(await eventService.getBookingsForUser(req.params.id, req.user))));
router.get('/:id/recommendations', allowRoles('HOST'), asyncHandler(async (req, res) => res.json(await marketplace.recommendForEvent(req.user.user_id, req.params.id))));
router.put('/:id', allowRoles('HOST'), asyncHandler(async (req, res) => res.json(await eventService.update(req.params.id, req.user.user_id, req.body))));
router.delete('/:id', allowRoles('HOST'), asyncHandler(async (req, res) => res.json(await eventService.remove(req.params.id, req.user.user_id))));

module.exports = router;
