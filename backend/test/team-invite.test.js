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
  siteInviteSeatLabel,
  SITE_INVITE_SEATS,
  staffScopeFor,
  InviteError,
  INVITE_KINDS,
} from "../lib/teamInvite.js";
import { SEATS, resolveAccountSeat } from "../lib/accountPermissions.js";
import { assignableTeams, isAssignableTeam, teamHiddenFrom, teamsVisibleTo } from "../lib/assignableTeams.js";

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

  test("League Office can invite to any team as any team account type", () => {
    assert.deepEqual(inviteSeatsFor(SEATS.LEAGUE_OFFICE), inviteSeatsFor(SEATS.WEBSITE_ADMIN));
    assert.ok(inviteSeatsFor(SEATS.LEAGUE_OFFICE).includes("Team Admin"));
  });

  test("team admins can invite as anything below Team Admin", () => {
    const seats = inviteSeatsFor(SEATS.TEAM_ADMIN);
    assert.ok(!seats.includes("Team Admin"));
    assert.deepEqual(seats, ["Player", "Coach", "Clubhouse Manager", "Private Widget Developer"]);
  });

  test("everyone else can't invite", () => {
    for (const seat of [SEATS.COACH, SEATS.PLAYER, SEATS.PUBLIC, SEATS.PUBLIC_WIDGET_DEVELOPER]) {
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

describe("site invites (no team)", () => {
  const invite = { teamId: null, teamRole: "Public Widget Developer" };

  test("site invites give Public Widget Developer, League Office or Website Admin", () => {
    assert.deepEqual(SITE_INVITE_SEATS, ["Public Widget Developer", "League Office", "Website Admin"]);
    assert.equal(siteInviteSeatLabel("league office"), "League Office");
    assert.equal(siteInviteSeatLabel("Team Admin"), null);
    assert.equal(siteInviteSeatLabel("Coach"), null);
  });

  test("Website Admin, like Team Admin, needs a one-person link", () => {
    assert.equal(inviteKindAllows("personal", "Website Admin"), true);
    assert.equal(inviteKindAllows("shared", "Website Admin"), false);
    assert.equal(inviteKindAllows("shared", "League Office"), true);
  });

  test("League Office and Website Admin links set the site-wide role", () => {
    for (const [teamRole, role, seat] of [
      ["League Office", "league office", SEATS.LEAGUE_OFFICE],
      ["Website Admin", "admin", SEATS.WEBSITE_ADMIN],
    ]) {
      const decision = inviteDecisionFor({ role: "public" }, { teamId: null, teamRole });
      assert.deepEqual(decision.fields, { role, isAdmin: false, teamRole: null });
      assert.equal(resolveAccountSeat({ role: decision.fields.role }), seat);
    }
  });

  test("a Public account becomes a widget developer", () => {
    const decision = inviteDecisionFor({ role: "public", team_id: null }, invite);
    assert.equal(decision.ok, true);
    assert.deepEqual(decision.fields, { role: "widget developer", isAdmin: false, teamRole: null });
    assert.equal(resolveAccountSeat({ role: decision.fields.role }), SEATS.PUBLIC_WIDGET_DEVELOPER);
  });

  test("a retired Team Side account can take one too", () => {
    assert.equal(inviteDecisionFor({ role: "team side" }, invite).ok, true);
  });

  test("an existing widget developer keeps their account", () => {
    const decision = inviteDecisionFor({ role: "widget developer" }, invite);
    assert.equal(decision.ok, true);
    assert.equal(decision.alreadyOnTeam, true);
  });

  test("team members and other site-wide accounts are turned down", () => {
    for (const user of [
      { role: "league", team_id: TEAM, team_role: "Coach" },
      { role: "admin" },
      { role: "league office" },
    ]) {
      const decision = inviteDecisionFor(user, invite);
      assert.equal(decision.ok, false, user.role);
      assert.equal(decision.status, 409);
    }
  });
});

describe("teams people can be put on", () => {
  const team = (name, code, league) => ({ team_name: name, team_code: code, is_league_team: league });

  test("league teams and Johns Hopkins, sorted by name", () => {
    const teams = [
      team("York Revolution", "YOR", true),
      team("ALPB Central Office", "ALPB", false),
      team("Johns Hopkins", "JHU", false),
      team(null, "HAG_FLY", false),
      team("  ", "X", true),
      team("Charleston Dirty Birds", "WES", true),
    ];
    assert.deepEqual(assignableTeams(teams).map((t) => t.team_name), ["Charleston Dirty Birds", "Johns Hopkins", "York Revolution"]);
  });

  test("ALPB Central Office is not a team people join", () => {
    assert.equal(isAssignableTeam(team("ALPB Central Office", "ALPB", false)), false);
    assert.equal(isAssignableTeam(null), false);
  });
});

describe("what each staff page viewer may do", () => {
  test("website admins invite and see every site-wide account type", () => {
    const scope = staffScopeFor(SEATS.WEBSITE_ADMIN);
    assert.deepEqual(scope.inviteTypes, ["Public Widget Developer", "League Office", "Website Admin"]);
    assert.deepEqual([...scope.listRoles].sort(), ["admin", "league office", "widget developer"]);
  });

  test("League Office invites and sees League Office only", () => {
    assert.deepEqual(staffScopeFor(SEATS.LEAGUE_OFFICE), { inviteTypes: ["League Office"], listRoles: ["league office"] });
  });

  test("everyone else gets nothing", () => {
    for (const seat of [SEATS.TEAM_ADMIN, SEATS.COACH, SEATS.PUBLIC, SEATS.PUBLIC_WIDGET_DEVELOPER]) {
      assert.deepEqual(staffScopeFor(seat), { inviteTypes: [], listRoles: [] }, seat);
    }
  });
});

describe("Johns Hopkins is hidden from League Office", () => {
  const jhu = { team_name: "Johns Hopkins", team_code: "JHU", is_league_team: false };
  const york = { team_name: "York Revolution", team_code: "YRK", is_league_team: true };

  test("League Office can't see Johns Hopkins but sees league teams", () => {
    assert.equal(teamHiddenFrom(SEATS.LEAGUE_OFFICE, jhu), true);
    assert.equal(teamHiddenFrom(SEATS.LEAGUE_OFFICE, york), false);
    assert.deepEqual(teamsVisibleTo(SEATS.LEAGUE_OFFICE, [jhu, york]), [york]);
  });

  test("website admins and Johns Hopkins members still see it", () => {
    for (const seat of [SEATS.WEBSITE_ADMIN, SEATS.TEAM_ADMIN, SEATS.PLAYER]) {
      assert.equal(teamHiddenFrom(seat, jhu), false, seat);
    }
    assert.deepEqual(teamsVisibleTo(SEATS.WEBSITE_ADMIN, [jhu, york]), [jhu, york]);
  });
});
