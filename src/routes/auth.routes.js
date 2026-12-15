const router = require('express').Router();
const authService = require('../services/auth.service');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { sessionCookieOptions } = require('../middleware/security');

function sendSession(res, result) {
  if (result.body.token) res.cookie('gather_session', result.body.token, sessionCookieOptions());
  const body = { ...result.body };
  if (process.env.NODE_ENV === 'production') delete body.token;
  res.status(result.status).json(body);
}

router.post('/register', asyncHandler(async (req, res) => {
  const result = await authService.register(req.body, { ip: req.ip });
  sendSession(res, result);
}));

router.post('/login', asyncHandler(async (req, res) => {
  const result = await authService.login(req.body, { ip: req.ip });
  sendSession(res, result);
}));

router.patch('/role', authenticate, asyncHandler(async (req, res) => {
  const user = await authService.changeRole(req.user.user_id, req.body.role);
  res.json({ message: 'Workspace changed', user });
}));

router.post('/logout', authenticate, asyncHandler(async (_req, res) => {
  await authService.revokeToken(_req.authToken, _req.user.user_id);
  res.clearCookie('gather_session', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api' });
  res.status(204).end();
}));

router.get('/profile', authenticate, asyncHandler(async (req, res) => {
  res.json(await authService.getProfile(req.user.user_id));
}));

router.post('/verify-email', asyncHandler(async (req, res) => {
  await authService.verifyEmail(req.body?.token);
  res.json({ message: 'Email verified. You can now sign in.' });
}));
router.post('/password-reset/request', asyncHandler(async (req, res) => {
  await authService.requestPasswordReset(req.body?.email, { ip: req.ip });
  res.status(202).json({ message: 'If that account exists, a reset email has been sent.' });
}));
router.post('/password-reset/confirm', asyncHandler(async (req, res) => {
  await authService.resetPassword(req.body?.token, req.body?.password);
  res.json({ message: 'Password reset. Sign in with your new password.' });
}));
router.patch('/profile', authenticate, asyncHandler(async (req, res) => {
  res.json(await authService.updateProfile(req.user.user_id, req.body));
}));

module.exports = router;
