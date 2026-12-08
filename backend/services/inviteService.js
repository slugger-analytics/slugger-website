/**
 * Stored team invites: create, check, use, list and cancel.
 * The rules for what is allowed live in ../lib/teamInvite.js.
 */

import crypto from "node:crypto";
import pool from "../db.js";
import {
  InviteError,
  createInviteToken,
  readInviteToken,
  inviteExpiry,
  inviteProblem,
} from "../lib/teamInvite.js";

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS team_invites (
    invite_id UUID PRIMARY KEY,
    team_id UUID REFERENCES team(team_id) ON DELETE CASCADE,
    team_role TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('personal', 'shared')),
    email TEXT,
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    cancelled_at TIMESTAMPTZ,
    cancelled_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    used_at TIMESTAMPTZ,
    used_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    use_count INTEGER NOT NULL DEFAULT 0,
    CHECK (kind = 'shared' OR email IS NOT NULL)
  );
  CREATE INDEX IF NOT EXISTS team_invites_team_id_idx ON team_invites (team_id);
  -- Site invites (widget developers) have no team.
  ALTER TABLE team_invites ALTER COLUMN team_id DROP NOT NULL;
`;

let schemaReady = null;

/** Creates the table once per process. Safe to call often. */
export function ensureInviteSchema() {
  if (!schemaReady) {
    schemaReady = pool.query(SCHEMA_SQL).catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

/** Real user ids only; the local test sessions use negative ids. */
const userRef = (id) => (Number.isInteger(Number(id)) && Number(id) > 0 ? Number(id) : null);

export async function createInvite({ teamId, teamRole, kind, email, createdBy }, now = Date.now()) {
  await ensureInviteSchema();
  const inviteId = crypto.randomUUID();
  const expiresAt = inviteExpiry(kind, now);
  const { rows } = await pool.query(
    `INSERT INTO team_invites (invite_id, team_id, team_role, kind, email, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [inviteId, teamId, teamRole, kind, kind === "personal" ? email : null, userRef(createdBy), expiresAt],
  );
  return { token: createInviteToken({ inviteId, expiresAt }, process.env.SESSION_SECRET), invite: rows[0] };
}

/**
 * The invite behind a link, if it can be used.
 * @param {string} token
 * @param {string} [email] the account using it, when known
 * @returns {Promise<{ inviteId: string, teamId: string, teamName: string, teamRole: string, kind: string, email: string | null, expiresAt: Date }>}
 */
export async function resolveInvite(token, email) {
  const { inviteId } = readInviteToken(token, process.env.SESSION_SECRET);
  await ensureInviteSchema();
  const { rows } = await pool.query(
    `SELECT i.*, t.team_name
       FROM team_invites i
       LEFT JOIN team t ON t.team_id = i.team_id
      WHERE i.invite_id = $1`,
    [inviteId],
  );
  const row = rows[0];
  if (row && row.team_id && !row.team_name) {
    throw new InviteError("The team in this invite no longer exists.", 404);
  }
  const problem = inviteProblem(row, email);
  if (problem) throw new InviteError(problem.message, problem.status);
  return {
    inviteId: row.invite_id,
    teamId: row.team_id == null ? null : String(row.team_id),
    teamName: row.team_name,
    teamRole: row.team_role,
    kind: row.kind,
    email: row.email,
    expiresAt: new Date(row.expires_at),
  };
}

/**
 * Records a use. For a one-person invite this succeeds only once, even if two
 * requests arrive together. Throws if the invite can no longer be used.
 * @param {import("pg").PoolClient | import("pg").Pool} [db] pass a client to use it inside a transaction
 */
export async function consumeInvite(inviteId, userId, db = pool) {
  const { rowCount } = await db.query(
    `UPDATE team_invites
        SET use_count = use_count + 1,
            used_at = COALESCE(used_at, NOW()),
            used_by = COALESCE(used_by, $2)
      WHERE invite_id = $1
        AND cancelled_at IS NULL
        AND expires_at > NOW()
        AND (kind = 'shared' OR used_at IS NULL)`,
    [inviteId, userRef(userId)],
  );
  if (rowCount === 0) {
    throw new InviteError("This invite link can no longer be used. Ask for a new one.", 410);
  }
}

/**
 * Invites for a team (or, with null, site invites) that can still be used,
 * newest first. `teamRoles` limits them to those account types.
 */
export async function listActiveInvites(teamId, teamRoles = null) {
  await ensureInviteSchema();
  const { rows } = await pool.query(
    `SELECT i.invite_id, i.kind, i.team_role, i.email, i.created_at, i.expires_at, i.use_count,
            NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS created_by_name,
            u.email AS created_by_email
       FROM team_invites i
       LEFT JOIN users u ON u.user_id = i.created_by
      WHERE i.team_id IS NOT DISTINCT FROM $1::uuid
        AND i.cancelled_at IS NULL
        AND i.expires_at > NOW()
        AND (i.kind = 'shared' OR i.used_at IS NULL)
        AND ($2::text[] IS NULL OR i.team_role = ANY($2::text[]))
      ORDER BY i.created_at DESC`,
    [teamId, teamRoles],
  );
  return rows.map((row) => ({
    inviteId: row.invite_id,
    kind: row.kind,
    accountType: row.team_role,
    email: row.email,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    useCount: row.use_count,
    createdBy: row.created_by_name || row.created_by_email || null,
  }));
}

/**
 * Cancels one of a team's invites (or, with null, a site invite), limited to
 * `teamRoles` when given. Returns false if there is no such invite.
 */
export async function cancelInvite(teamId, inviteId, userId, teamRoles = null) {
  await ensureInviteSchema();
  const { rowCount } = await pool.query(
    `UPDATE team_invites
        SET cancelled_at = COALESCE(cancelled_at, NOW()),
            cancelled_by = COALESCE(cancelled_by, $3)
      WHERE invite_id = $1 AND team_id IS NOT DISTINCT FROM $2::uuid
        AND ($4::text[] IS NULL OR team_role = ANY($4::text[]))`,
    [inviteId, teamId, userRef(userId), teamRoles],
  );
  return rowCount > 0;
}
