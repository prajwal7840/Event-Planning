const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { users, queries } = require('../repositories');
const emailService = require('./email.service');
const AppError = require('../utils/appError');
const { getConfig } = require('../config/env');
const jwtSecret = () => {
  const secret = getConfig().security.jwtSecret;
  if (!secret || secret.length < 32) {
    throw new AppError(500, 'Configure a JWT_SECRET of at least 32 characters in .env');
  }
  return secret;
};
const { validRoles } = require('./authorization.service');
const strongPassword = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const statefulSessions = () => getConfig().accountSecurity.statefulSessions;
const emailVerificationRequired = () => getConfig().accountSecurity.emailVerification;
const loginProtectionEnabled = () => getConfig().accountSecurity.loginLockout;
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const newOpaqueToken = () => crypto.randomBytes(32).toString('base64url');
const sessionHours = () => getConfig().security.sessionHours;

async function audit(userId, action, outcome, context = {}) {
  if (statefulSessions()) await queries.audit(userId, action, outcome, context.ip || null, context.metadata || null);
}

async function issueToken(userId) {
  const sessionId = crypto.randomUUID();
  if (statefulSessions()) await queries.createSession(sessionId, userId, new Date(Date.now() + sessionHours() * 3600000));
  return jwt.sign({ sub: String(userId), jti: sessionId }, jwtSecret(),
    { algorithm: 'HS256', audience: 'gather-api', issuer: 'gather-api', expiresIn: getConfig().security.jwtExpiresIn });
}

async function sendAccountToken(user, type) {
  const token = newOpaqueToken();
  const expires = new Date(Date.now() + (type === 'PASSWORD_RESET' ? 60 : 24 * 60) * 60000);
  await queries.createAccountToken(user.user_id, sha256(token), type, expires);
  const action = type === 'PASSWORD_RESET' ? 'reset-password' : 'verify-email';
  const url = `${getConfig().appBaseUrl}/login?${action}=${encodeURIComponent(token)}`;
  const subject = type === 'PASSWORD_RESET' ? 'Reset your Gather password' : 'Verify your Gather email address';
  const text = `${subject}: ${url}`;
  return emailService.sendAccountEmail(user.email, subject, text, `<p>${htmlEscape(subject)}</p><p><a href="${htmlEscape(url)}">Continue securely</a></p>`);
}
const htmlEscape = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

async function register({ name, email, password, role, age, phone, city, share_phone_with_invitees }, context = {}) {
  const sharePhone = share_phone_with_invitees === true || share_phone_with_invitees === 'true' || share_phone_with_invitees === 'on';
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254)
    throw new AppError(400, 'A name and valid email address are required');
  const numericAge = Number(age);
  if (!Number.isInteger(numericAge) || numericAge < 1 || numericAge > 120)
    throw new AppError(400, 'Age must be a whole number between 1 and 120');
  if (phone != null && (typeof phone !== 'string' || phone.trim().length > 30))
    throw new AppError(400, 'Phone number must be 30 characters or fewer');
  if (city != null && (typeof city !== 'string' || city.trim().length > 100))
    throw new AppError(400, 'City must be 100 characters or fewer');
  if (sharePhone && !phone) throw new AppError(400, 'Add a phone number before sharing it with invitees');
  if (typeof password !== 'string' || !strongPassword.test(password))
    throw new AppError(400, 'Password must be at least 8 characters and include an uppercase letter, a lowercase letter, a number, and a special character');
  if (!validRoles.includes(role)) throw new AppError(400, 'role must be HOST, VENDOR or INVITEE');
  jwtSecret();
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await users.create({ name: String(name).trim(), email: normalizedEmail, password_hash: passwordHash, role,
    age: numericAge, phone: phone ? phone.trim() : null, city: city ? city.trim() : null,
    share_phone_with_invitees: sharePhone });
  if (emailVerificationRequired()) {
    try {
      await sendAccountToken(user, 'EMAIL_VERIFICATION');
    } catch (error) {
      // Without the email the account could never be verified, and the address would stay taken.
      console.error(`VERIFICATION_EMAIL_FAILED: ${error.message}`);
      await users.delete(user.user_id);
      await audit(null, 'REGISTER', 'FAILURE', context);
      const failure = new AppError(503, "We couldn't send your verification email. Please try again in a few minutes.");
      failure.expose = true;
      throw failure;
    }
    await audit(user.user_id, 'REGISTER', 'SUCCESS', context);
    return { status: 201, body: { message: 'Account created. Check your email to verify your account.', user: { user_id: user.user_id, name: user.name, email: user.email, role: user.role } } };
  }
  const token = await issueToken(user.user_id);
  await audit(user.user_id, 'REGISTER', 'SUCCESS', context);
  return { status: 201, body: { message: 'Account created', token, user: { user_id: user.user_id, name: user.name, email: user.email, role: user.role } } };
}

async function login({ email, password }, context = {}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const user = await queries.findUserByEmail(normalizedEmail);
  if (loginProtectionEnabled() && user?.locked_until && new Date(user.locked_until) > new Date()) { await audit(user.user_id, 'LOGIN_LOCKED', 'FAILURE', context); throw new AppError(429, 'Too many sign-in attempts. Try again later.'); }
  if (!user || !(await bcrypt.compare(String(password || ''), user.password_hash))) {
    if (loginProtectionEnabled() && user) await queries.recordFailedLogin(user.user_id, getConfig().security.loginFailureLimit, getConfig().security.loginLockoutMinutes);
    await audit(user?.user_id, 'LOGIN', 'FAILURE', context); throw new AppError(401, 'Invalid email or password');
  }
  if (loginProtectionEnabled()) await queries.clearFailedLogin(user.user_id);
  if (emailVerificationRequired() && !user.email_verified_at) {
    // The password was correct, so it is safe to send a fresh link to the account's own address.
    const resent = await sendAccountToken(user, 'EMAIL_VERIFICATION').then(() => true, error => { console.error(`VERIFICATION_EMAIL_FAILED: ${error.message}`); return false; });
    throw new AppError(403, resent ? 'Verify your email address before signing in. We have sent you a new verification link.' : 'Verify your email address before signing in.');
  }
  const token = await issueToken(user.user_id);
  await audit(user.user_id, 'LOGIN', 'SUCCESS', context);
  return { status: 200, body: { message: 'Login successful', token, user: { user_id: user.user_id, name: user.name, email: user.email, role: user.role } } };
}

async function verifyEmail(token) {
  const userId = await queries.consumeAccountToken(sha256(String(token || '')), 'EMAIL_VERIFICATION');
  if (!userId) throw new AppError(400, 'This verification link is invalid or has expired');
  await queries.markEmailVerified(userId); await audit(userId, 'EMAIL_VERIFIED', 'SUCCESS');
}

async function requestPasswordReset(email, context = {}) {
  const user = await queries.findUserByEmail(String(email || '').trim().toLowerCase());
  if (user) { await sendAccountToken(user, 'PASSWORD_RESET'); await audit(user.user_id, 'PASSWORD_RESET_REQUESTED', 'SUCCESS', context); }
}

async function resetPassword(token, password) {
  if (typeof password !== 'string' || !strongPassword.test(password)) throw new AppError(400, 'Password must meet the password requirements');
  const userId = await queries.consumeAccountToken(sha256(String(token || '')), 'PASSWORD_RESET');
  if (!userId) throw new AppError(400, 'This reset link is invalid or has expired');
  await queries.changePassword(userId, await bcrypt.hash(password, 12));
  await queries.revokeAllSessions(userId); await audit(userId, 'PASSWORD_RESET', 'SUCCESS');
}

async function changeRole(userId, role) {
  if (getConfig().production || process.env.ALLOW_SELF_SERVICE_ROLE_SWITCH === 'false') throw new AppError(403, 'Role changes require administrator approval');
  if (!validRoles.includes(role)) throw new AppError(400, 'role must be HOST, VENDOR or INVITEE');
  const user = await users.update(userId, { role });
  return { user_id: user.user_id, name: user.name, email: user.email, role: user.role };
}

async function getProfile(userId) {
  const profile = await users.findById(userId);
  if (!profile) throw new AppError(404, 'Profile not found');
  const { password_hash, ...safe } = profile.toJSON();
  return safe;
}

async function updateProfile(userId, data) {
  const changes = {};
  if (Object.hasOwn(data, 'phone')) {
    if (data.phone != null && (typeof data.phone !== 'string' || data.phone.trim().length > 30)) throw new AppError(400, 'Phone number must be 30 characters or fewer');
    changes.phone = data.phone ? data.phone.trim() : null;
  }
  if (Object.hasOwn(data, 'city')) {
    if (data.city != null && (typeof data.city !== 'string' || data.city.trim().length > 100)) throw new AppError(400, 'City must be 100 characters or fewer');
    changes.city = data.city ? data.city.trim() : null;
  }
  if (Object.hasOwn(data, 'share_phone_with_invitees')) {
    if (typeof data.share_phone_with_invitees !== 'boolean') throw new AppError(400, 'share_phone_with_invitees must be a boolean');
    changes.share_phone_with_invitees = data.share_phone_with_invitees;
  }
  if (changes.share_phone_with_invitees && !(changes.phone || (await users.findById(userId))?.phone))
    throw new AppError(400, 'Add a phone number before sharing it with invitees');
  if (!Object.keys(changes).length) throw new AppError(400, 'Provide phone, city, or share_phone_with_invitees');
  await users.update(userId, changes);
  return getProfile(userId);
}

async function authenticateToken(token) {
  const secret = jwtSecret();
  let payload;
  try {
    payload = jwt.verify(token, secret, { algorithms: ['HS256'], audience: 'gather-api', issuer: 'gather-api' });
  } catch (_error) {
    throw new AppError(401, 'Invalid or expired token');
  }
  const userId = Number(payload.sub);
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new AppError(401, 'Invalid or expired token');
  if (statefulSessions() && (!payload.jti || !await queries.isSessionActive(payload.jti, userId))) throw new AppError(401, 'Invalid or expired token');
  const user = await queries.findUserById(userId);
  if (!user || !validRoles.includes(user.role)) throw new AppError(401, 'Invalid or expired token');
  return user;
}

async function revokeToken(token, userId) {
  if (!statefulSessions()) return;
  const payload = jwt.verify(token, jwtSecret(), { algorithms: ['HS256'], audience: 'gather-api', issuer: 'gather-api' });
  if (payload.jti) await queries.revokeSession(payload.jti, userId);
  await audit(userId, 'LOGOUT', 'SUCCESS');
}

module.exports = { register, login, changeRole, getProfile, updateProfile, authenticateToken, revokeToken, verifyEmail, requestPasswordReset, resetPassword };
