/**
 * Filters for the website admin Site Activity dashboard.
 * Everything from the query string is checked here, so the SQL in
 * activityService only ever sees known values.
 */

import { SEATS } from "./accountPermissions.js";

export const EVENT_TYPES = ["sign_in", "sign_up"];
export const BUCKETS = ["day", "week", "month"];
export const ACCOUNT_STATUSES = ["all", "active", "inactive", "never"];
/** Columns each table can be sorted by. */
export const EVENT_SORTS = ["at", "name", "email", "seat", "team", "type"];
export const ACCOUNT_SORTS = ["name", "email", "seat", "team", "lastSignIn", "signIns", "joined"];
export const EVENT_RETENTION_DAYS = 365;
export const ACTIVITY_TIME_ZONE = "America/New_York";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = EVENT_RETENTION_DAYS + 31;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN_SEATS = new Set(Object.values(SEATS));

function parseDate(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function list(value) {
  if (Array.isArray(value)) return value.flatMap(list);
  if (typeof value !== "string") return [];
  return value.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
}

/** A bucket size that keeps the chart readable for the range. */
export function defaultBucket(rangeDays) {
  if (rangeDays <= 45) return "day";
  if (rangeDays <= 180) return "week";
  return "month";
}

/**
 * @param {Record<string, unknown>} query  req.query
 * @param {Date} now
 */
export function parseActivityFilters(query = {}, now = new Date()) {
  let to = parseDate(query.to) ?? now;
  let from = parseDate(query.from) ?? new Date(to.getTime() - 30 * DAY_MS);
  if (from > to) [from, to] = [to, from];
  if (to > now) to = now;
  if (from > to) from = new Date(to.getTime() - DAY_MS);
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    from = new Date(to.getTime() - MAX_RANGE_DAYS * DAY_MS);
  }
  const rangeDays = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY_MS));

  const bucketParam = list(query.bucket)[0];
  const bucket = BUCKETS.includes(bucketParam) ? bucketParam : defaultBucket(rangeDays);

  const wanted = list(query.events).filter((type) => EVENT_TYPES.includes(type));
  const events = wanted.length > 0 ? [...new Set(wanted)] : [...EVENT_TYPES];

  const seats = [...new Set(list(query.seat).filter((seat) => KNOWN_SEATS.has(seat)))];

  const teamParam = typeof query.teamId === "string" ? query.teamId.trim() : "";
  const teamId = UUID.test(teamParam) ? teamParam.toLowerCase() : null;

  const search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";

  const statusParam = list(query.status)[0];
  const status = ACCOUNT_STATUSES.includes(statusParam) ? statusParam : "all";

  const sortParam = typeof query.sort === "string" ? query.sort.trim() : "";
  const sort = EVENT_SORTS.includes(sortParam) || ACCOUNT_SORTS.includes(sortParam) ? sortParam : null;
  const dirParam = list(query.dir)[0];
  const dir = dirParam === "asc" || dirParam === "desc" ? dirParam : null;

  const limit = Math.min(200, Math.max(1, Number.parseInt(query.limit, 10) || 50));
  const offset = Math.max(0, Number.parseInt(query.offset, 10) || 0);

  return { from, to, rangeDays, bucket, events, seats, teamId, search, status, sort, dir, limit, offset };
}

/** The window of the same length just before the chosen one, for change arrows. */
export function previousWindow({ from, to }) {
  const length = to.getTime() - from.getTime();
  return { from: new Date(from.getTime() - length), to: new Date(from.getTime()) };
}

/** Escape % and _ so a search for "a_b" matches literally. */
export function likePattern(search) {
  return `%${search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

const ACCOUNT_SORT_VALUE = {
  name: (a) => (a.name || a.email).toLowerCase(),
  email: (a) => a.email.toLowerCase(),
  seat: (a) => a.seat,
  team: (a) => (a.team ? a.team.toLowerCase() : null),
  lastSignIn: (a) => (a.lastSignInAt ? new Date(a.lastSignInAt).getTime() : null),
  signIns: (a) => a.signInsInRange,
  joined: (a) => (a.createdAt ? new Date(a.createdAt).getTime() : null),
};

/** Sort accounts; empty values always go last. Default: most recent sign-in first. */
export function compareAccounts(sort, dir) {
  const key = ACCOUNT_SORT_VALUE[sort] ? sort : "lastSignIn";
  const textual = ["name", "email", "seat", "team"].includes(key);
  const direction = (dir ?? (textual ? "asc" : "desc")) === "asc" ? 1 : -1;
  const value = ACCOUNT_SORT_VALUE[key];
  return (a, b) => {
    const x = value(a);
    const y = value(b);
    if (x == null && y == null) return a.email.localeCompare(b.email);
    if (x == null) return 1;
    if (y == null) return -1;
    const order = typeof x === "string" ? x.localeCompare(y) : x - y;
    return order !== 0 ? order * direction : a.email.localeCompare(b.email);
  };
}
