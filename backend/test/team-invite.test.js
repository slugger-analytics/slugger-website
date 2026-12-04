/**
 * Team invite links: account type set by the inviter, who may invite, and
 * which existing accounts can use an invite.
 *
 * Run: node --test backend/test/team-invite.test.js
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import {
  createInviteToken,
  readInviteToken,
  inviteSeatLabel,
  inviteSeatsFor,
  inviteDecisionFor,
  inviteKind,
  inviteKindAllows,
  inviteExpiry,
  inviteProblem,
  normalizeInviteEmail,
  InviteError,
  INVITE_KINDS,
} from "../lib/teamInvite.js";
import { SEATS, resolveAccountSeat } from "../lib/accountPermissions.js";

const SECRET = "test-secret";
const TEAM = "486934a5-8ef5-4441-b55c-ab75be7e2fcf";
const OTHER_TEAM = "207f6237-0000-4000-8000-000000000000";
const INVITE_ID = "6f1c2c1e-4a7b-4d0e-9a51-2b1f0c3d4e5f";
const HOUR = 60 * 60 * 1000;

describe("invite tokens", () => {
  test("a token only names the stored invite", () => {
    const token = createInviteToken({ inviteId: INVITE_ID, expiresAt: new Date(Date.now() + HOUR) }, SECRET);
    assert.deepEqual(readInviteToken(token, SECRET), { inviteId: INVITE_ID });
    assert.deepEqual(Object.keys(jwt.decode(token)).sort(), ["exp", "iat", "inviteId", "purpose"]);
  });

  test("a token stops working when its invite expires", () => {
    const expired = createInviteToken({ inviteId: INVITE_ID, expiresAt: new Date(Date.now() - HOUR) }, SECRET);
    assert.throws(() => readInviteToken(expired, SECRET), /expired/);
  });

  test("a tampered or foreign token is refused", () => {
    const token = createInviteToken({ inviteId: INVITE_ID, expiresAt: new Date(Date.now() + HOUR) }, "another-secret");
    assert.throws(() => readInviteToken(token, SECRET), InviteError);
    assert.throws(() => readInviteToken("", SECRET), InviteError);
    const wrongPurpose = jwt.sign({ purpose: "password-reset", inviteId: INVITE_ID }, SECRET);
    assert.throws(() => readInviteToken(wrongPurpose, SECRET), /not a team invite/);
  });

  test("links from before stored invites are refused as out of date", () => {
    const legacy = jwt.sign({ teamId: TEAM, exp: Math.floor(Date.now() / 1000) + 60 }, SECRET);
    assert.throws(() => readInviteToken(legacy, SECRET), /out of date/);
    const unstored = jwt.sign({ purpose: "team-invite", teamId: TEAM, teamRole: "Coach" }, SECRET);
    assert.throws(() => readInviteToken(unstored, SECRET), /out of date/);
  });
});

describe("kinds of invite", () => {
  test("one-person links last 24 hours, shared links 7 days", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    assert.equal(inviteExpiry("personal", now).toISOString(), "2026-12-04T12:00:00.000Z");
    assert.equal(inviteExpiry("shared", now).toISOString(), "2026-12-10T12:00:00.000Z");
    assert.deepEqual(Object.keys(INVITE_KINDS), ["personal", "shared"]);
  });

  test("only known kinds are accepted", () => {
    assert.equal(inviteKind("Shared"), "shared");
    assert.equal(inviteKind("personal"), "personal");
    assert.equal(inviteKind("anyone"), null);
    assert.equal(inviteKind(undefined), null);
  });

  test("Team Admin can only be given through a one-person link", () => {
    assert.equal(inviteKindAllows("personal", "Team Admin"), true);
    assert.equal(inviteKindAllows("shared", "Team Admin"), false);
    assert.equal(inviteKindAllows("shared", "Player"), true);
    assert.equal(inviteKindAllows("bogus", "Player"), false);
  });

  test("invite emails are checked and lowercased", () => {
    assert.equal(normalizeInviteEmail("  Coach@Example.COM "), "coach@example.com");
    assert.equal(normalizeInviteEmail("not-an-email"), null);
    assert.equal(normalizeInviteEmail(""), null);
  });
});

describe("whether a stored invite can be used", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  const later = new Date(now + HOUR).toISOString();
  const personal = { kind: "personal", email: "coach@example.com", expires_at: later };
  const shared = { kind: "shared", email: null, expires_at: later, use_count: 3 };

  test("a live invite can be used", () => {
    assert.equal(inviteProblem(personal, "coach@example.com", now), null);
    assert.equal(inviteProblem(shared, "anyone@example.com", now), null);
    assert.equal(inviteProblem(personal, undefined, now), null, "the sign-up page checks before an email is known");
  });

  test("the invited email matches without case", () => {
    assert.equal(inviteProblem(personal, "Coach@Example.com", now), null);
  });

  test("a one-person invite refuses any other email", () => {
    assert.match(inviteProblem(personal, "someone@example.com", now).message, /different email/);
  });

  test("a one-person invite works once", () => {
    assert.match(inviteProblem({ ...personal, used_at: later }, "coach@example.com", now).message, /already been used/);
  });

  test("a shared invite keeps working after it has been used", () => {
    assert.equal(inviteProblem({ ...shared, used_at: later }, "anyone@example.com", now), null);
  });

  test("cancelled, expired and missing invites are refused", () => {
    assert.match(inviteProblem({ ...shared, cancelled_at: later }, null, now).message, /cancelled/);
    assert.match(inviteProblem({ ...shared, expires_at: new Date(now).toISOString() }, null, now).message, /expired/);
    assert.match(inviteProblem(undefined, null, now).message, /invalid/);
  });
});

describe("who may invite as what", () => {
  test("account type names are matched without case", () => {
    assert.equal(inviteSeatLabel("clubhouse manager"), "Clubhouse Manager");
    assert.equal(inviteSeatLabel("admin"), null);
    assert.equal(inviteSeatLabel(undefined), null);
  });

  test("website admins can invite as any team account type, Team Admin included", () => {
    assert.ok(inviteSeatsFor(SEATS.WEBSITE_ADMIN).includes("Team Admin"));
    assert.ok(inviteSeatsFor(SEATS.WEBSITE_ADMIN).includes("Player"));
  });

  test("team admins can invite as anything below Team Admin", () => {
    const seats = inviteSeatsFor(SEATS.TEAM_ADMIN);
    assert.ok(!seats.includes("Team Admin"));
    assert.deepEqual(seats, ["Player", "Coach", "Clubhouse Manager", "Private Widget Developer"]);
  });

  test("everyone else can't invite", () => {
    for (const seat of [SEATS.COACH, SEATS.PLAYER, SEATS.LEAGUE_OFFICE, SEATS.PUBLIC]) {
      assert.deepEqual(inviteSeatsFor(seat), [], seat);
    }
  });
});

describe("using an invite with an existing account", () => {
  const invite = { teamId: TEAM, teamRole: "Player" };

  test("a public account joins as the account type on the invite", () => {
    const decision = inviteDecisionFor({ role: "public", team_id: null }, invite);
    assert.equal(decision.ok, true);
    assert.deepEqual(decision.fields, { role: "league", isAdmin: false, teamRole: "Player" });
    const stored = { role: decision.fields.role, team_role: decision.fields.teamRole, is_admin: false, team_id: TEAM };
    assert.equal(resolveAccountSeat(stored), SEATS.PLAYER);
  });

  test("a Team Admin invite makes the person a team admin", () => {
    const decision = inviteDecisionFor({ role: "user" }, { teamId: TEAM, teamRole: "Team Admin" });
    assert.equal(decision.fields.isAdmin, true);
  });

  test("site-wide accounts are turned down instead of losing their access", () => {
    for (const role of ["admin", "league office", "widget developer"]) {
      const decision = inviteDecisionFor({ role }, invite);
      assert.equal(decision.ok, false, role);
      assert.equal(decision.status, 409);
    }
  });

  test("an account on another team is turned down", () => {
    const decision = inviteDecisionFor({ role: "league", team_id: OTHER_TEAM, team_role: "Coach" }, invite);
    assert.equal(decision.ok, false);
  });

  test("an account already on this team keeps its account type", () => {
    const decision = inviteDecisionFor({ role: "league", team_id: TEAM, team_role: "Team Admin", is_admin: true }, invite);
    assert.equal(decision.ok, true);
    assert.equal(decision.alreadyOnTeam, true);
    assert.equal(decision.fields, undefined);
  });
});
