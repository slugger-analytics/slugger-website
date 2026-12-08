/**
 * Team invite links.
 *
 * Each invite is a row in team_invites; the link carries a signed token that
 * points at that row. The row is the source of truth, so an invite can be
 * cancelled, used up, or expire. There are two kinds:
 *  - personal: for one email address, usable once, for 24 hours. The only
 *    kind that can make someone a Team Admin.
 *  - shared: for anyone with the link, usable many times, for 7 days.
 * Whoever creates the link picks the account type.
 *
 * Team invites put someone on one team. Site invites (no team) are made by
 * website admins from the Admin Staff page and give a site-wide account
 * type: Public Widget Developer, League Office or Website Admin.
 * Public sign-up without a link only ever makes Public Access accounts.
 */

import jwt from "jsonwebtoken";
import {
  ASSIGNABLE_TEAM_SEATS,
  SEATS,
  resolveAccountSeat,
  roleFieldsForAssignedSeat,
} from "./accountPermissions.js";

const HOUR_SECONDS = 60 * 60;
/** How long each kind of invite lasts. */
export const INVITE_KINDS = {
  personal: { ttlSeconds: 24 * HOUR_SECONDS, label: "One person" },
  shared: { ttlSeconds: 7 * 24 * HOUR_SECONDS, label: "Shared team link" },
};
const PURPOSE = "team-invite";
const TEAM_ADMIN = "Team Admin";
/** Account types a site invite (no team) can give, and the users.role each one is stored as. */
export const SITE_INVITE_SEATS = ["Public Widget Developer", "League Office", "Website Admin"];
const SITE_SEAT_ROLES = {
  "Public Widget Developer": "widget developer",
  "League Office": "league office",
  "Website Admin": "admin",
};
/** Account types strong enough that only a one-person link may give them. */
const ONE_PERSON_ONLY = new Set([TEAM_ADMIN, "Website Admin"]);

export class InviteError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The stored label ("Player", "Team Admin", ...) for a requested account type, or null. */
export function inviteSeatLabel(value) {
  const wanted = String(value || "").trim().toLowerCase();
  return ASSIGNABLE_TEAM_SEATS.find((seat) => seat.toLowerCase() === wanted) ?? null;
}

/**
 * What a viewer of the staff page may do. Website admins (Admin Staff) see
 * and invite every site-wide account type. League Office (League Staff)
 * sees and invites League Office only. Anyone else gets nothing.
 * @returns {{ inviteTypes: string[], listRoles: string[] }}
 */
export function staffScopeFor(seat) {
  if (seat === SEATS.WEBSITE_ADMIN) {
    return { inviteTypes: [...SITE_INVITE_SEATS], listRoles: Object.values(SITE_SEAT_ROLES) };
  }
  if (seat === SEATS.LEAGUE_OFFICE) {
    return { inviteTypes: ["League Office"], listRoles: [SITE_SEAT_ROLES["League Office"]] };
  }
  return { inviteTypes: [], listRoles: [] };
}

/** The stored label for a requested site account type, or null. */
export function siteInviteSeatLabel(value) {
  const wanted = String(value || "").trim().toLowerCase();
  return SITE_INVITE_SEATS.find((seat) => seat.toLowerCase() === wanted) ?? null;
}

/** "personal" or "shared", or null for anything else. */
export function inviteKind(value) {
  const kind = String(value || "").trim().toLowerCase();
  return Object.hasOwn(INVITE_KINDS, kind) ? kind : null;
}

/**
 * Which account types an inviter may hand out.
 * Website admins and League Office may invite to any team as any team
 * account type, Team Admin included (one-person links only).
 * Team admins may invite as anything below Team Admin.
 */
export function inviteSeatsFor(inviterSeat) {
  if (inviterSeat === SEATS.WEBSITE_ADMIN || inviterSeat === SEATS.LEAGUE_OFFICE) return [...ASSIGNABLE_TEAM_SEATS];
  if (inviterSeat === SEATS.TEAM_ADMIN) return ASSIGNABLE_TEAM_SEATS.filter((seat) => seat !== TEAM_ADMIN);
  return [];
}

/** Team Admin and Website Admin are only given through a one-person link, never a shared one. */
export function inviteKindAllows(kind, teamRole) {
  if (!inviteKind(kind)) return false;
  return !(ONE_PERSON_ONLY.has(teamRole) && kind !== "personal");
}

export function normalizeInviteEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** When an invite of this kind made now runs out. */
export function inviteExpiry(kind, now = Date.now()) {
  return new Date(now + INVITE_KINDS[kind].ttlSeconds * 1000);
}

/** The signed token for the link. It only names the invite row. */
export function createInviteToken({ inviteId, expiresAt }, secret) {
  return jwt.sign(
    { purpose: PURPOSE, inviteId, exp: Math.floor(new Date(expiresAt).getTime() / 1000) },
    secret,
  );
}

/** @returns {{ inviteId: string }} */
export function readInviteToken(token, secret) {
  let decoded;
  try {
    decoded = jwt.verify(String(token || ""), secret);
  } catch (error) {
    if (error?.name === "TokenExpiredError") {
      throw new InviteError("This invite link has expired. Ask for a new one.", 410);
    }
    throw new InviteError("This invite link is invalid. Ask for a new one.");
  }
  if (decoded?.purpose && decoded.purpose !== PURPOSE) throw new InviteError("This is not a team invite link.");
  if (!decoded?.inviteId) {
    throw new InviteError("This invite link is out of date. Ask for a new one.", 410);
  }
  return { inviteId: String(decoded.inviteId) };
}

/**
 * Why a stored invite can't be used right now, or null if it can.
 * `email` is the account using it; leave it out when no one is signed in yet
 * (the sign-up page checking the link before the form is filled in).
 * @returns {{ message: string, status: number } | null}
 */
export function inviteProblem(row, email, now = Date.now()) {
  if (!row) return { message: "This invite link is invalid. Ask for a new one.", status: 404 };
  if (row.cancelled_at) return { message: "This invite link was cancelled. Ask for a new one.", status: 410 };
  if (new Date(row.expires_at).getTime() <= now) {
    return { message: "This invite link has expired. Ask for a new one.", status: 410 };
  }
  if (row.kind === "personal") {
    if (row.used_at) return { message: "This invite link has already been used. Ask for a new one.", status: 410 };
    if (email != null && String(email).trim().toLowerCase() !== String(row.email).toLowerCase()) {
      return { message: "This invite link is for a different email address.", status: 403 };
    }
  }
  return null;
}

/**
 * Whether an existing account can use a team invite, and the fields to save.
 * Site-wide accounts (website admin, league office, public widget developer)
 * are not team members, so an invite would take their access away; they are
 * turned down. An account already on a different team is turned down too.
 * An account already on this team keeps its current account type.
 */
export function inviteDecisionFor(user, invite) {
  const seat = resolveAccountSeat(user);
  if (invite.teamId == null) return siteInviteDecisionFor(user, seat, invite);
  if ([SEATS.WEBSITE_ADMIN, SEATS.LEAGUE_OFFICE, SEATS.PUBLIC_WIDGET_DEVELOPER].includes(seat)) {
    return {
      ok: false,
      status: 409,
      message: "This account has site-wide access and can't join a team through an invite. Ask a website admin to change it.",
    };
  }
  const currentTeam = user.team_id ?? user.teamId;
  if (currentTeam != null && String(currentTeam) !== "" && String(currentTeam) !== invite.teamId) {
    return { ok: false, status: 409, message: "This account is already on a different team." };
  }
  if (currentTeam != null && String(currentTeam) === invite.teamId) {
    return { ok: true, alreadyOnTeam: true };
  }
  return { ok: true, alreadyOnTeam: false, fields: roleFieldsForAssignedSeat(invite.teamRole) };
}

/**
 * A site invite upgrades a Public (or retired Team Side) account that is on
 * no team. Accounts that already have this type keep it; any other account
 * type is left alone and turned down.
 */
function siteInviteDecisionFor(user, seat, invite) {
  const role = SITE_SEAT_ROLES[invite.teamRole];
  if (!role) return { ok: false, status: 400, message: "This invite link has an unknown account type." };
  if (resolveAccountSeat({ role }) === seat) return { ok: true, alreadyOnTeam: true };
  const onTeam = (user.team_id ?? user.teamId) != null && String(user.team_id ?? user.teamId) !== "";
  if (onTeam || ![SEATS.PUBLIC, SEATS.TEAM_SIDE].includes(seat)) {
    return {
      ok: false,
      status: 409,
      message: "This account already has a different account type. Ask a website admin to change it.",
    };
  }
  return { ok: true, alreadyOnTeam: false, fields: { role, isAdmin: false, teamRole: null } };
}
