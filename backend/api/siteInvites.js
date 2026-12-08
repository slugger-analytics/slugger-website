/**
 * Staff page routes. Website admins (Admin Staff) see the site-wide accounts
 * and invite people to a site-wide account type (Public Widget Developer,
 * League Office, Website Admin). League Office (League Staff) sees and
 * invites League Office only. What each viewer may do comes from
 * staffScopeFor. The invite routes have the same shape as the team invite
 * routes in teams.js, without a team.
 */
import { Router } from "express";
import { refreshUserAdminStatus } from "../middleware/permission-guards.js";
import { permissionsForSeat, resolveAccountSeat } from "../lib/accountPermissions.js";
import pool from "../db.js";
import {
  inviteKind,
  inviteKindAllows,
  normalizeInviteEmail,
  siteInviteSeatLabel,
  staffScopeFor,
} from "../lib/teamInvite.js";
import { createInvite, listActiveInvites, cancelInvite } from "../services/inviteService.js";

const router = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_LABELS = { admin: "Website Admin", "league office": "League Office", "widget developer": "Public Widget Developer" };

/** Website admins and League Office only; puts what they may do on req.staffScope. */
function requireStaffPage(req, res, next) {
  const seat = resolveAccountSeat(req.session?.user);
  if (!req.session?.user || !permissionsForSeat(seat).staffPage) {
    return res.status(403).json({ success: false, message: "Only website admins and League Office can manage staff." });
  }
  req.staffScope = staffScopeFor(seat);
  next();
}

router.post("/invite", refreshUserAdminStatus, requireStaffPage, async (req, res) => {
  try {
    const kind = inviteKind(req.body?.kind);
    if (!kind) {
      return res.status(400).json({ success: false, message: "Choose a one-person link or a shared link." });
    }
    const accountType = siteInviteSeatLabel(req.body?.accountType);
    const allowed = req.staffScope.inviteTypes.filter((seat) => inviteKindAllows(kind, seat));
    if (!accountType || !allowed.includes(accountType)) {
      return res.status(400).json({
        success: false,
        message: `Choose an account type for this invite: ${allowed.join(", ")}.`,
      });
    }
    const email = kind === "personal" ? normalizeInviteEmail(req.body?.email) : null;
    if (kind === "personal" && !email) {
      return res.status(400).json({ success: false, message: "Enter the email address of the person you're inviting." });
    }
    const { token, invite } = await createInvite({
      teamId: null,
      teamRole: accountType,
      kind,
      email,
      createdBy: req.session.user?.user_id,
    });
    res.status(200).json({
      success: true,
      message: "Invite link generated successfully",
      token,
      inviteId: invite.invite_id,
      kind,
      email,
      teamName: null,
      accountType,
      expiresAt: new Date(invite.expires_at).toISOString(),
    });
  } catch (error) {
    console.error("Error generating site invite link:", error);
    res.status(500).json({ success: false, message: "Failed to generate invite link" });
  }
});

// the site-wide accounts the viewer may see (League Office sees only League Office)
router.get("/staff", refreshUserAdminStatus, requireStaffPage, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT user_id, first_name, last_name, email, role, last_sign_in_at
         FROM users
        WHERE role = ANY($1::text[])
        ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'league office' THEN 1 ELSE 2 END, lower(email)`,
      [req.staffScope.listRoles],
    );
    res.status(200).json({
      success: true,
      data: rows.map((row) => ({
        userId: row.user_id,
        name: [row.first_name, row.last_name].filter(Boolean).join(" ") || null,
        email: row.email,
        accountType: ROLE_LABELS[row.role],
        lastSignInAt: row.last_sign_in_at,
      })),
    });
  } catch (error) {
    console.error("Error listing staff accounts:", error);
    res.status(500).json({ success: false, message: "Failed to load staff accounts" });
  }
});

router.get("/invites", refreshUserAdminStatus, requireStaffPage, async (req, res) => {
  try {
    res.status(200).json({ success: true, data: await listActiveInvites(null, req.staffScope.inviteTypes) });
  } catch (error) {
    console.error("Error listing site invite links:", error);
    res.status(500).json({ success: false, message: "Failed to load invite links" });
  }
});

router.delete("/invites/:inviteId", refreshUserAdminStatus, requireStaffPage, async (req, res) => {
  try {
    const { inviteId } = req.params;
    const found = UUID.test(inviteId) && (await cancelInvite(null, inviteId, req.session.user?.user_id, req.staffScope.inviteTypes));
    if (!found) return res.status(404).json({ success: false, message: "Invite link not found" });
    res.status(200).json({ success: true, message: "Invite link cancelled" });
  } catch (error) {
    console.error("Error cancelling site invite link:", error);
    res.status(500).json({ success: false, message: "Failed to cancel invite link" });
  }
});

export default router;
