/**
 * Sign-in and sign-up activity for the website admin dashboard.
 *
 * What is stored:
 *  - users.last_sign_in_at: the latest sign-in for each account, kept for
 *    the life of the account.
 *  - auth_events: one row per sign-in or sign-up (who, seat, team, when).
 *    No IP address or browser is stored. Rows older than
 *    EVENT_RETENTION_DAYS are deleted, and an account's rows go with it.
 *
 * Recording never blocks or fails a sign-in: every write here catches its
 * own errors.
 */

import pool from "../db.js";
import { resolveAccountSeat } from "../lib/accountPermissions.js";
import {
  EVENT_RETENTION_DAYS,
  ACTIVITY_TIME_ZONE,
  previousWindow,
  likePattern,
  compareAccounts,
} from "../lib/activityFilters.js";

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS auth_events (
    event_id BIGSERIAL PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('sign_in', 'sign_up')),
    user_id INTEGER REFERENCES users(user_id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    seat TEXT,
    team_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS auth_events_created_at_idx ON auth_events (created_at);
  CREATE INDEX IF NOT EXISTS auth_events_user_id_idx ON auth_events (user_id);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;
`;

const DAY_MS = 24 * 60 * 60 * 1000;
let schemaReady = null;
let lastPrune = 0;

/** Creates the table and column once per process. Safe to call often. */
export function ensureActivitySchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await pool.query(SCHEMA_SQL);
      await backfillSignUps();
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

/**
 * Accounts created before tracking started get a sign-up event from
 * users.created_at, so the sign-up chart is not empty on day one.
 */
async function backfillSignUps() {
  const { rows } = await pool.query(
    `SELECT u.user_id, u.email, u.role, u.is_admin, u.team_role, u.team_id,
            u.created_at AT TIME ZONE 'UTC' AS created_at
       FROM users u
      WHERE u.created_at IS NOT NULL
        AND u.created_at > (NOW() AT TIME ZONE 'UTC') - make_interval(days => $1)
        AND NOT EXISTS (
          SELECT 1 FROM auth_events e
           WHERE e.user_id = u.user_id AND e.event_type = 'sign_up'
        )`,
    [EVENT_RETENTION_DAYS],
  );
  for (const user of rows) {
    await pool.query(
      `INSERT INTO auth_events (event_type, user_id, email, seat, team_id, created_at)
       VALUES ('sign_up', $1, $2, $3, $4, $5)`,
      [user.user_id, user.email, resolveAccountSeat(user), user.team_id, user.created_at],
    );
  }
}

async function pruneOldEvents() {
  if (Date.now() - lastPrune < DAY_MS) return;
  lastPrune = Date.now();
  await pool.query(
    "DELETE FROM auth_events WHERE created_at < NOW() - make_interval(days => $1)",
    [EVENT_RETENTION_DAYS],
  );
}

async function recordEvent(type, user) {
  await ensureActivitySchema();
  await pool.query(
    `INSERT INTO auth_events (event_type, user_id, email, seat, team_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      type,
      user.user_id ?? null,
      String(user.email || "").toLowerCase(),
      resolveAccountSeat(user),
      user.team_id ?? null,
    ],
  );
}

/** @param {object} user  users row */
export async function recordSignIn(user) {
  try {
    await recordEvent("sign_in", user);
    await pool.query("UPDATE users SET last_sign_in_at = NOW() WHERE user_id = $1", [user.user_id]);
    await pruneOldEvents();
  } catch (error) {
    console.error("[activity] could not record sign-in:", error.message);
  }
}

/** @param {object} user  users row, or { email, role } for a pending developer */
export async function recordSignUp(user) {
  try {
    await recordEvent("sign_up", user);
  } catch (error) {
    console.error("[activity] could not record sign-up:", error.message);
  }
}

// ---------------------------------------------------------------------------
// Dashboard queries
// ---------------------------------------------------------------------------

/**
 * WHERE clause shared by the summary and event list.
 * Returns SQL text using $1.. placeholders starting at `start`.
 */
function eventFilters(filters, start = 1) {
  const clauses = [];
  const values = [];
  // Every "?" in sql becomes the placeholder for this one value.
  const add = (sql, value) => {
    values.push(value);
    clauses.push(sql.replaceAll("?", `$${start + values.length - 1}`));
  };
  add("e.event_type = ANY(?)", filters.events);
  if (filters.seats.length > 0) add("e.seat = ANY(?)", filters.seats);
  if (filters.teamId) add("e.team_id = ?", filters.teamId);
  if (filters.search) {
    add(
      "(e.email ILIKE ? ESCAPE '\\' OR (u.first_name || ' ' || u.last_name) ILIKE ? ESCAPE '\\')",
      likePattern(filters.search),
    );
  }
  return { sql: clauses.join(" AND "), values };
}

async function totalsFor(filters, from, to) {
  const where = eventFilters(filters, 3);
  const { rows } = await pool.query(
    `SELECT
        COUNT(*) FILTER (WHERE e.event_type = 'sign_in')::int AS sign_ins,
        COUNT(DISTINCT e.user_id) FILTER (WHERE e.event_type = 'sign_in')::int AS active_users,
        COUNT(*) FILTER (WHERE e.event_type = 'sign_up')::int AS sign_ups
       FROM auth_events e
       LEFT JOIN users u ON u.user_id = e.user_id
      WHERE e.created_at >= $1 AND e.created_at < $2 AND ${where.sql}`,
    [from, to, ...where.values],
  );
  return rows[0];
}

export async function getActivitySummary(filters) {
  await ensureActivitySchema();
  const prev = previousWindow(filters);
  const where = eventFilters(filters, 5);

  const [current, previous, series, bySeat, accounts] = await Promise.all([
    totalsFor(filters, filters.from, filters.to),
    totalsFor(filters, prev.from, prev.to),
    pool.query(
      `WITH buckets AS (
         SELECT generate_series(
                  date_trunc($3, $1::timestamptz AT TIME ZONE $4),
                  date_trunc($3, $2::timestamptz AT TIME ZONE $4),
                  ('1 ' || $3)::interval
                ) AS bucket
       ),
       counts AS (
         SELECT date_trunc($3, e.created_at AT TIME ZONE $4) AS bucket,
                COUNT(*) FILTER (WHERE e.event_type = 'sign_in')::int AS sign_ins,
                COUNT(DISTINCT e.user_id) FILTER (WHERE e.event_type = 'sign_in')::int AS active_users,
                COUNT(*) FILTER (WHERE e.event_type = 'sign_up')::int AS sign_ups
           FROM auth_events e
           LEFT JOIN users u ON u.user_id = e.user_id
          WHERE e.created_at >= $1 AND e.created_at < $2 AND ${where.sql}
          GROUP BY 1
       )
       SELECT to_char(b.bucket, 'YYYY-MM-DD') AS bucket,
              COALESCE(c.sign_ins, 0) AS sign_ins,
              COALESCE(c.active_users, 0) AS active_users,
              COALESCE(c.sign_ups, 0) AS sign_ups
         FROM buckets b
         LEFT JOIN counts c ON c.bucket = b.bucket
        ORDER BY b.bucket`,
      [filters.from, filters.to, filters.bucket, ACTIVITY_TIME_ZONE, ...where.values],
    ),
    pool.query(
      `SELECT COALESCE(e.seat, 'unknown') AS seat,
              COUNT(*) FILTER (WHERE e.event_type = 'sign_in')::int AS sign_ins,
              COUNT(*) FILTER (WHERE e.event_type = 'sign_up')::int AS sign_ups
         FROM auth_events e
         LEFT JOIN users u ON u.user_id = e.user_id
        WHERE e.created_at >= $1 AND e.created_at < $2 AND ${eventFilters(filters, 3).sql}
        GROUP BY 1
        ORDER BY 2 DESC, 3 DESC`,
      [filters.from, filters.to, ...eventFilters(filters, 3).values],
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE last_sign_in_at IS NULL)::int AS never_signed_in
         FROM users`,
    ),
  ]);

  return {
    range: {
      from: filters.from.toISOString(),
      to: filters.to.toISOString(),
      bucket: filters.bucket,
      timeZone: ACTIVITY_TIME_ZONE,
    },
    totals: {
      signIns: current.sign_ins,
      activeUsers: current.active_users,
      signUps: current.sign_ups,
      totalAccounts: accounts.rows[0].total,
      neverSignedIn: accounts.rows[0].never_signed_in,
    },
    previousTotals: {
      signIns: previous.sign_ins,
      activeUsers: previous.active_users,
      signUps: previous.sign_ups,
    },
    series: series.rows.map((row) => ({
      bucket: row.bucket,
      signIns: row.sign_ins,
      activeUsers: row.active_users,
      signUps: row.sign_ups,
    })),
    bySeat: bySeat.rows.map((row) => ({
      seat: row.seat,
      signIns: row.sign_ins,
      signUps: row.sign_ups,
    })),
  };
}

const EVENT_ORDER = {
  at: "e.created_at",
  name: "lower(COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), e.email))",
  email: "lower(e.email)",
  seat: "e.seat",
  team: "lower(t.team_name)",
  type: "e.event_type",
};

/** Rows in one group collapse into one: every sign-in of one account, or a single sign-up. */
const ROW_GROUP =
  "CASE WHEN e.event_type = 'sign_in' THEN 'in:' || COALESCE(e.user_id::text, e.email) ELSE 'up:' || e.event_id::text END";

export async function getActivityEvents(filters) {
  await ensureActivitySchema();
  // Column and direction come from fixed lists, never from the request text.
  const sortKey = EVENT_ORDER[filters.sort] ? filters.sort : "at";
  const dir = filters.dir ?? (sortKey === "at" ? "desc" : "asc");
  const orderBy = `${EVENT_ORDER[sortKey]} ${dir === "asc" ? "ASC" : "DESC"} NULLS LAST`;
  const where = eventFilters(filters, 3);
  const n = 3 + where.values.length;
  // Sign-ins collapse to one row per account: its latest sign-in in the
  // range, with how many sign-ins it had. Every sign-up keeps its own row.
  // The charts use every stored sign-in, so their totals are unaffected.
  const { rows } = await pool.query(
    `SELECT e.event_id, e.event_type, e.email, e.seat, e.created_at,
            e.user_id, u.first_name, u.last_name, t.team_name, e.sign_ins,
            COUNT(*) OVER()::int AS total
       FROM (
         SELECT e.*,
                ROW_NUMBER() OVER (PARTITION BY ${ROW_GROUP} ORDER BY e.created_at DESC, e.event_id DESC) AS latest,
                COUNT(*) OVER (PARTITION BY ${ROW_GROUP})::int AS sign_ins
           FROM auth_events e
           LEFT JOIN users u ON u.user_id = e.user_id
          WHERE e.created_at >= $1 AND e.created_at < $2 AND ${where.sql}
       ) e
       LEFT JOIN users u ON u.user_id = e.user_id
       LEFT JOIN team t ON t.team_id = e.team_id
      WHERE e.latest = 1
      ORDER BY ${orderBy}, e.created_at DESC, e.event_id DESC
      LIMIT $${n} OFFSET $${n + 1}`,
    [filters.from, filters.to, ...where.values, filters.limit, filters.offset],
  );
  return {
    total: rows[0]?.total ?? 0,
    events: rows.map((row) => ({
      id: String(row.event_id),
      type: row.event_type,
      email: row.email,
      name: [row.first_name, row.last_name].filter(Boolean).join(" ") || null,
      seat: row.seat,
      team: row.team_name ?? null,
      at: row.created_at,
      signIns: row.event_type === "sign_in" ? row.sign_ins : null,
    })),
  };
}

/**
 * Every account with its last sign-in and how often it signed in during
 * the chosen range. Seats are worked out in JS with the same rules as
 * the rest of the site, so filtering by seat happens after the query.
 */
export async function getActivityAccounts(filters) {
  await ensureActivitySchema();
  const values = [filters.from, filters.to];
  const clauses = [];
  if (filters.teamId) {
    values.push(filters.teamId);
    clauses.push(`u.team_id = $${values.length}`);
  }
  if (filters.search) {
    values.push(likePattern(filters.search));
    clauses.push(
      `(u.email ILIKE $${values.length} ESCAPE '\\' OR (u.first_name || ' ' || u.last_name) ILIKE $${values.length} ESCAPE '\\')`,
    );
  }
  const { rows } = await pool.query(
    `SELECT u.user_id, u.email, u.first_name, u.last_name, u.role, u.is_admin,
            u.team_role, u.team_id, t.team_name,
            u.created_at AT TIME ZONE 'UTC' AS created_at,
            u.last_sign_in_at,
            COALESCE(s.sign_ins, 0)::int AS sign_ins_in_range
       FROM users u
       LEFT JOIN team t ON t.team_id = u.team_id
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS sign_ins
           FROM auth_events
          WHERE event_type = 'sign_in' AND created_at >= $1 AND created_at < $2
          GROUP BY user_id
       ) s ON s.user_id = u.user_id
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
    `,
    values,
  );

  const accounts = rows
    .map((row) => ({
      id: row.user_id,
      email: row.email,
      name: [row.first_name, row.last_name].filter(Boolean).join(" ") || null,
      seat: resolveAccountSeat(row),
      team: row.team_name ?? null,
      createdAt: row.created_at,
      lastSignInAt: row.last_sign_in_at,
      signInsInRange: row.sign_ins_in_range,
    }))
    .filter((account) => filters.seats.length === 0 || filters.seats.includes(account.seat))
    .filter((account) => {
      if (filters.status === "active") return account.signInsInRange > 0;
      if (filters.status === "inactive") return account.lastSignInAt && account.signInsInRange === 0;
      if (filters.status === "never") return !account.lastSignInAt;
      return true;
    });

  accounts.sort(compareAccounts(filters.sort, filters.dir));

  return {
    total: accounts.length,
    accounts: accounts.slice(filters.offset, filters.offset + filters.limit),
  };
}
