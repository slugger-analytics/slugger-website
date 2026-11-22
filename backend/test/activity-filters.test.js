/**
 * Site Activity filter parsing.
 *
 * Run: node --test backend/test/activity-filters.test.js
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  parseActivityFilters,
  previousWindow,
  likePattern,
  defaultBucket,
  EVENT_TYPES,
  compareAccounts,
} from "../lib/activityFilters.js";
import { requireSiteAdmin } from "../middleware/permission-guards.js";

const NOW = new Date("2026-11-21T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("parseActivityFilters", () => {
  test("defaults to the last 30 days of both event types", () => {
    const f = parseActivityFilters({}, NOW);
    assert.equal(f.to.getTime(), NOW.getTime());
    assert.equal(f.from.getTime(), NOW.getTime() - 30 * DAY);
    assert.deepEqual(f.events, EVENT_TYPES);
    assert.equal(f.bucket, "day");
    assert.deepEqual(f.seats, []);
    assert.equal(f.teamId, null);
    assert.equal(f.status, "all");
  });

  test("a future end date is pulled back to now and swapped dates are fixed", () => {
    const f = parseActivityFilters({ from: "2026-12-30", to: "2026-11-01" }, NOW);
    assert.equal(f.from.toISOString(), "2026-11-01T00:00:00.000Z");
    assert.equal(f.to.getTime(), NOW.getTime());
  });

  test("the range is capped near the retention window", () => {
    const f = parseActivityFilters({ from: "2020-01-01" }, NOW);
    assert.ok(NOW.getTime() - f.from.getTime() <= 396 * DAY);
  });

  test("unknown events, seats, buckets and statuses are dropped", () => {
    const f = parseActivityFilters(
      { events: "sign_in,drop_table", seat: "coach,evil", bucket: "hour", status: "x" },
      NOW,
    );
    assert.deepEqual(f.events, ["sign_in"]);
    assert.deepEqual(f.seats, ["coach"]);
    assert.equal(f.bucket, "day");
    assert.equal(f.status, "all");
  });

  test("a team id must be a uuid", () => {
    assert.equal(parseActivityFilters({ teamId: "1 OR 1=1" }, NOW).teamId, null);
    const id = "3f2a1b4c-0000-4000-8000-1234567890ab";
    assert.equal(parseActivityFilters({ teamId: id }, NOW).teamId, id);
  });

  test("limit and offset stay in bounds", () => {
    const f = parseActivityFilters({ limit: "5000", offset: "-3" }, NOW);
    assert.equal(f.limit, 200);
    assert.equal(f.offset, 0);
  });
});

describe("helpers", () => {
  test("longer ranges use bigger chart buckets", () => {
    assert.equal(defaultBucket(7), "day");
    assert.equal(defaultBucket(90), "week");
    assert.equal(defaultBucket(365), "month");
  });

  test("the previous window has the same length and ends where this one starts", () => {
    const from = new Date("2026-11-01T00:00:00Z");
    const to = new Date("2026-11-08T00:00:00Z");
    const prev = previousWindow({ from, to });
    assert.equal(prev.to.getTime(), from.getTime());
    assert.equal(prev.from.toISOString(), "2026-10-25T00:00:00.000Z");
  });

  test("search wildcards are matched literally", () => {
    assert.equal(likePattern("a_b%"), "%a\\_b\\%%");
  });
});

describe("activity routes are website admin only", () => {
  function run(user) {
    let status = 200;
    let passed = false;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    requireSiteAdmin({ session: { user } }, res, () => { passed = true; });
    return { status, passed };
  }

  test("a website admin passes", () => {
    assert.equal(run({ role: "admin" }).passed, true);
  });

  test("team admins and league office are refused", () => {
    assert.equal(run({ role: "league", team_id: "t", is_admin: true }).status, 403);
    assert.equal(run({ role: "league office" }).status, 403);
    assert.equal(run(undefined).status, 403);
  });
});

describe("sorting", () => {
  const accounts = [
    { email: "c@x.edu", name: "Cara Lee", seat: "coach", team: null, lastSignInAt: null, signInsInRange: 0, createdAt: "2026-01-01" },
    { email: "a@x.edu", name: "Abe Zed", seat: "website admin", team: "Ducks", lastSignInAt: "2026-11-20T10:00:00Z", signInsInRange: 4, createdAt: "2026-03-01" },
    { email: "b@x.edu", name: null, seat: "public", team: "Blue Crabs", lastSignInAt: "2026-11-21T10:00:00Z", signInsInRange: 1, createdAt: "2026-02-01" },
  ];
  const order = (sort, dir) => [...accounts].sort(compareAccounts(sort, dir)).map((a) => a.email);

  test("accounts default to most recent sign-in first, never-signed-in last", () => {
    assert.deepEqual(order(), ["b@x.edu", "a@x.edu", "c@x.edu"]);
    assert.deepEqual(order("lastSignIn", "asc"), ["a@x.edu", "b@x.edu", "c@x.edu"]);
  });

  test("accounts sort alphabetically by name, using email when there is no name", () => {
    assert.deepEqual(order("name", "asc"), ["a@x.edu", "b@x.edu", "c@x.edu"]);
    assert.deepEqual(order("name", "desc"), ["c@x.edu", "b@x.edu", "a@x.edu"]);
  });

  test("empty teams stay last in either direction", () => {
    assert.deepEqual(order("team", "asc"), ["b@x.edu", "a@x.edu", "c@x.edu"]);
    assert.deepEqual(order("team", "desc"), ["a@x.edu", "b@x.edu", "c@x.edu"]);
  });

  test("only known sort columns and directions are accepted", () => {
    const f = parseActivityFilters({ sort: "name; DROP TABLE users", dir: "sideways" }, NOW);
    assert.equal(f.sort, null);
    assert.equal(f.dir, null);
    const g = parseActivityFilters({ sort: "lastSignIn", dir: "asc" }, NOW);
    assert.equal(g.sort, "lastSignIn");
    assert.equal(g.dir, "asc");
  });
});
