const { queries } = require('../repositories');
const Invitation = require('../domain/entities').Invitation;
const AppError = require('../utils/appError');
const emailService = require('./email.service');
const { getConfig } = require('../config/env');

async function createForEvent(userId, eventId, invitees) {
  const config = getConfig();
  if (!Array.isArray(invitees) || !invitees.length || invitees.length > config.invitations.maxPerRequest) throw new AppError(400, `invitees must contain between 1 and ${config.invitations.maxPerRequest} entries`);
  if (!await queries.hostOwnsEvent(eventId, userId)) throw new AppError(404, 'Event not found');
  const byEmail = new Map();
  for (const invitee of invitees) {
    const email = String(invitee.email || '').trim().toLowerCase();
    const name = String(invitee.name || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new AppError(400, 'Every invitee must have a valid email');
    if (name.length > 120) throw new AppError(400, 'Every invitee name must be 120 characters or fewer');
    byEmail.set(email, { name, email });
  }
  const created = await queries.createInvitations(eventId, [...byEmail.values()], { hostId: userId, dailyLimit: config.invitations.quotaEnabled ? config.invitations.dailyLimit : null });
  if (created.quotaExceeded) throw new AppError(429, 'Invitation sending limit reached. Try again later.');
  const event = await queries.findInvitationEventDetails(eventId);
  const results = new Array(created.length);
  let next = 0;
  async function deliver() {
    while (next < created.length) {
      const index = next++;
      const invite = created[index];
      if (invite.shouldDeliver === false) { results[index] = { ...invite, duplicate: true, shouldDeliver: undefined }; continue; }
    let status = invite.delivery_status;
    let deliveryError = null;
    try {
      const result = await emailService.sendInvitation(invite.email, event);
      if (result.sent) status = 'EMAIL_SENT';
    } catch (error) {
      deliveryError = String(error.message || 'Email delivery failed').slice(0, 255);
      if (status !== 'IN_APP') status = 'FAILED';
    }
    await queries.updateInvitationDelivery(invite.invitation_id, status, deliveryError);
      results[index] = { ...invite, delivery_status: status, delivery_error: deliveryError, shouldDeliver: undefined };
    }
  }
  await Promise.all(Array.from({ length: Math.min(config.email.concurrency, created.length) }, deliver));
  return results;
}

async function listMine(user) {
  return queries.listInvitationsFor(user);
}

async function listForEvent(userId, eventId) {
  if (!await queries.hostOwnsEvent(eventId, userId)) throw new AppError(404, 'Event not found');
  return queries.listInvitationsForEvent(eventId, userId);
}

async function rsvp(user, id, status) {
  const validation = Invitation.validateRsvp(status);
  if (validation) throw new AppError(400, validation);
  if (!await queries.updateRsvp(id, user, status)) throw new AppError(404, 'Invitation not found for this user');
  const invite = await queries.findInvitationHost(id);
  if (invite) await queries.createNotification(invite.host_id, `${user.name} responded ${status.toLowerCase()} to the invitation for ${invite.event_name}.`, 'INVITATION_RSVP');
}

module.exports = { createForEvent, listForEvent, listMine, rsvp };
