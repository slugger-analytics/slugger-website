/**
 * Admin Staff page: website admins see the site-wide accounts and invite
 * people to a site-wide account type (Public Widget Developer, League
 * Office, Website Admin) that isn't on a team. The invite routes have the
 * same shape as the team invite routes in teams.js, without a team.
 */
import { Router } from "express";
import { requireSiteAdmin, refreshUserAdminStatus } from "../middleware/permission-guards.js";
import pool from "../db.js";
import {
  inviteKind,
  inviteKindAllows,
  normalizeInviteEmail,
  siteInviteSeatLabel,
  SITE_INVITE_SEATS,
} from "../lib/teamInvite.js";
import { createInvite, listActiveInvites, cancelInvite } from "../services/inviteService.js";

const router = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.post("/invite", refreshUserAdminStatus, requireSiteAdmin, async (req, res) => {
  try {
    const kind = inviteKind(req.body?.kind);
    if (!kind) {
      return res.status(400).json({ success: false, message: "Choose a one-person link or a shared link." });
    }
    const accountType = siteInviteSeatLabel(req.body?.accountType);
    if (!accountType || !inviteKindAllows(kind, accountType)) {
      return res.status(400).json({
        success: false,
        message: `Choose an account type for this invite: ${SITE_INVITE_SEATS.filter((seat) => inviteKindAllows(kind, seat)).join(", ")}.`,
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

// the site-wide accounts: website admins, League Office and widget developers
router.get("/staff", refreshUserAdminStatus, requireSiteAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT user_id, first_name, last_name, email, role, last_sign_in_at
         FROM users
        WHERE role IN ('admin', 'league office', 'widget developer')
        ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'league office' THEN 1 ELSE 2 END, lower(email)`,
    );
    const label = { admin: "Website Admin", "league office": "League Office", "widget developer": "Public Widget Developer" };
    res.status(200).json({
      success: true,
      data: rows.map((row) => ({
        userId: row.user_id,
        name: [row.first_name, row.last_name].filter(Boolean).join(" ") || null,
        email: row.email,
        accountType: label[row.role],
        lastSignInAt: row.last_sign_in_at,
      })),
    });
  } catch (error) {
    console.error("Error listing staff accounts:", error);
    res.status(500).json({ success: false, message: "Failed to load staff accounts" });
  }
});

router.get("/invites", refreshUserAdminStatus, requireSiteAdmin, async (req, res) => {
  try {
    res.status(200).json({ success: true, data: await listActiveInvites(null) });
  } catch (error) {
    console.error("Error listing site invite links:", error);
    res.status(500).json({ success: false, message: "Failed to load invite links" });
  }
});

router.delete("/invites/:inviteId", refreshUserAdminStatus, requireSiteAdmin, async (req, res) => {
  try {
    const { inviteId } = req.params;
    const found = UUID.test(inviteId) && (await cancelInvite(null, inviteId, req.session.user?.user_id));
    if (!found) return res.status(404).json({ success: false, message: "Invite link not found" });
    res.status(200).json({ success: true, message: "Invite link cancelled" });
  } catch (error) {
    console.error("Error cancelling site invite link:", error);
    res.status(500).json({ success: false, message: "Failed to cancel invite link" });
  }
});

export default router;
