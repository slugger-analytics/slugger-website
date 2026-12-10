import { Router } from "express";
import { validationMiddleware } from "../middleware/validation-middleware.js";
import {
  getTeams,
  getTeam,
  getTeamMembers,
  getTeamMember,
  promoteTeamMember,
  demoteTeamMember,
  updateMemberTeam,
  updateMemberRole,
} from "../services/teamService.js";
import { getTeamMemberSchema, getTeamSchema } from "../validators/schemas.js";
import { getUserData } from "../services/widgetService.js";
import pool from "../db.js";
import { requireTeamAdmin, requireInviter, refreshUserAdminStatus } from "../middleware/permission-guards.js";
import { requireTeamMembership } from "../middleware/ownership-guards.js";
import { rejectTeamMemberMove } from "../lib/teamMemberMove.js";
import { resolveAccountSeat } from "../lib/accountPermissions.js";
import { assignableTeams, isAssignableTeam, teamsVisibleTo } from "../lib/assignableTeams.js";
import {
  inviteKind,
  inviteKindAllows,
  inviteSeatLabel,
  inviteSeatsFor,
  normalizeInviteEmail,
  InviteError,
} from "../lib/teamInvite.js";
import { createInvite, resolveInvite, listActiveInvites, cancelInvite } from "../services/inviteService.js";

const router = Router();

// get all teams; ?assignable=true returns only teams people can be put on
router.get("/", async (req, res) => {
  try {
    const all = await getTeams();
    const assignable = req.query.assignable === "true" ? assignableTeams(all) : all;
    // League Office doesn't see the Johns Hopkins research team.
    const teams = req.session?.user ? teamsVisibleTo(resolveAccountSeat(req.session.user), assignable) : assignable;
    res.status(200).json({
      success: true,
      message: "Teams fetched successfully",
      data: teams,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: `Error fetching teams: ${error.message}`,
    });
  }
});

// get a team by id
router.get(
  "/:teamId",
  validationMiddleware({ paramsSchema: getTeamSchema }),
  async (req, res) => {
    try {
      const id = req.params.teamId;
      const team = await getTeam(id);
      res.status(200).json({
        success: true,
        message: "Team fetched successfully",
        data: team,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: `Error fetching team: ${error.message}`,
      });
    }
  },
);

// get all members from a team
router.get(
  "/:teamId/members",
  requireTeamMembership,
  validationMiddleware({ paramsSchema: getTeamSchema }),
  async (req, res) => {
    try {
      const teamId = req.params.teamId;
      const members = await getTeamMembers(teamId);
      res.status(200).json({
        success: true,
        message: `Team members fetched successfully`,
        data: members,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: `Error fetching team members: ${error.message}`,
      });
    }
  },
);

// get a team member by id
router.get(
  "/:teamId/members/:memberId",
  requireTeamMembership,
  validationMiddleware({ paramsSchema: getTeamMemberSchema }),
  async (req, res) => {
    try {
      const teamId = req.params.teamId;
      const memberId = parseInt(req.params.memberId);
      const member = await getTeamMember(teamId, memberId);
      res.status(200).json({
        success: true,
        message: `Team member fetched successfully`,
        data: member,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: `Error fetching team member: ${error.message}`,
      });
    }
  },
);

// promote a team member
router.post(
  "/:teamId/members/:memberId/promote",
  requireTeamAdmin,
  requireTeamMembership,
  validationMiddleware({ paramsSchema: getTeamMemberSchema }),
  async (req, res) => {
    try {
      const teamId = req.params.teamId;
      const memberId = parseInt(req.params.memberId);
      const team = await getTeam(teamId); // ensure team exists
      if (!team) {
        return res.status(404).json({
          success: false,
          message: "Team not found"
        });
      }
      const member = await getTeamMember(teamId, memberId); // ensure team member exists
      if (!member) {
        return res.status(404).json({
          success: false,
          message: "Team member not found"
        });
      }
      const promotedMember = await promoteTeamMember(teamId, memberId);
      res.status(200).json({
        success: true,
        message: `Team member promoted successfully`,
        data: promotedMember,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: `Error promoting team member: ${error.message}`,
      });
    }
  },
);

// demote a team member
router.post(
  "/:teamId/members/:memberId/demote",
  requireTeamAdmin,
  requireTeamMembership,
  validationMiddleware({ paramsSchema: getTeamMemberSchema }),
  async (req, res) => {
    try {
      const teamId = req.params.teamId;
      const memberId = parseInt(req.params.memberId);
      const team = await getTeam(teamId); // ensure team exists
      if (!team) {
        return res.status(404).json({
          success: false,
          message: "Team not found"
        });
      }
      const member = await getTeamMember(teamId, memberId); // ensure team member exists
      if (!member) {
        return res.status(404).json({
          success: false,
          message: "Team member not found"
        });
      }
      const demotedMember = await demoteTeamMember(teamId, memberId);
      res.status(200).json({
        success: true,
        message: `Team member demoted successfully`,
        data: demotedMember,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: `Error demoting team member: ${error.message}`,
      });
    }
  },
);


// update a team member's role
router.post(
  "/:teamId/members/:memberId/role",
  requireTeamAdmin,
  requireTeamMembership,
  validationMiddleware({ paramsSchema: getTeamMemberSchema }),
  async (req, res) => {
    try {
      const teamId = req.params.teamId;
      const memberId = parseInt(req.params.memberId);
      const { role } = req.body;

      if (!role) {
        return res.status(400).json({
          success: false,
          message: "Role is required",
        });
      }

      const team = await getTeam(teamId); // ensure team exists
      if (!team) {
        return res.status(404).json({
          success: false,
          message: "Team not found"
        });
      }
      const member = await getTeamMember(teamId, memberId); // ensure team member exists
      if (!member) {
        return res.status(404).json({
          success: false,
          message: "Team member not found"
        });
      }
      const updatedMember = await updateMemberRole(teamId, memberId, role);
      res.status(200).json({
        success: true,
        message: `Team member role updated successfully`,
        data: updatedMember,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: `Error updating member role: ${error.message}`,
      });
    }
  },
);

// change a member's team
router.patch(
  "/:teamId/members/:memberId",
  requireTeamAdmin,
  requireTeamMembership,
  validationMiddleware({ paramsSchema: getTeamMemberSchema }),
  async (req, res) => {
    try {
      const origTeamId = req.params.teamId;
      const memberId = parseInt(req.params.memberId);
      const { teamId: newTeamId } = req.body;
      const team = await getTeam(origTeamId); // ensure team exists
      if (!team) {
        return res.status(404).json({
          success: false,
          message: "Team not found"
        });
      }
      const member = await getTeamMember(origTeamId, memberId);
      const rejected = rejectTeamMemberMove({
        isSiteAdmin: req.session?.user?.role === "admin",
        origTeamId,
        newTeamId,
        memberFound: Boolean(member),
      });
      if (rejected) {
        return res.status(rejected.status).json({
          success: false,
          message: rejected.message,
        });
      }
      if (!isAssignableTeam(await getTeam(newTeamId).catch(() => null))) {
        return res.status(400).json({
          success: false,
          message: "Members can only be moved to league teams and Johns Hopkins.",
        });
      }
      const updatedMember = await updateMemberTeam(origTeamId, newTeamId, memberId);
      if (!updatedMember) {
        return res.status(404).json({
          success: false,
          message: "Team member not found",
        });
      }
      res.status(200).json({
        success: true,
        message: `Team member's team changed successfully`,
        data: updatedMember,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: `Error changing member's team: ${error.message}`,
      });
    }
  },
);

// invite a new member to a team
router.post("/:teamId/invite", refreshUserAdminStatus, requireInviter, requireTeamMembership, async (req, res) => {
  try {
    const teamId = req.params.teamId;
    const team = await getTeam(teamId);
    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }
    if (!isAssignableTeam(team)) {
      return res.status(400).json({
        success: false,
        message: "Invites can only be made for league teams and Johns Hopkins. Front office staff get a League Office account from the Admin Staff page.",
      });
    }

    // The inviter picks the kind of link and the account type the person joins as.
    const kind = inviteKind(req.body?.kind);
    if (!kind) {
      return res.status(400).json({ success: false, message: "Choose a one-person link or a shared team link." });
    }
    const teamRole = inviteSeatLabel(req.body?.accountType);
    const allowed = inviteSeatsFor(resolveAccountSeat(req.session.user)).filter((seat) => inviteKindAllows(kind, seat));
    if (!teamRole || !allowed.includes(teamRole)) {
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
      teamId: String(team.team_id),
      teamRole,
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
      teamName: team.team_name,
      accountType: teamRole,
      expiresAt: new Date(invite.expires_at).toISOString(),
    });
  } catch (error) {
    console.error("Error generating invite link:", error);
    res.status(500).json({ success: false, message: "Failed to generate invite link" });
  }
});

// a team's invite links that can still be used
router.get("/:teamId/invites", refreshUserAdminStatus, requireInviter, requireTeamMembership, async (req, res) => {
  try {
    const invites = await listActiveInvites(req.params.teamId);
    res.status(200).json({ success: true, data: invites });
  } catch (error) {
    console.error("Error listing invite links:", error);
    res.status(500).json({ success: false, message: "Failed to load invite links" });
  }
});

// cancel one of a team's invite links
router.delete("/:teamId/invites/:inviteId", refreshUserAdminStatus, requireInviter, requireTeamMembership, async (req, res) => {
  try {
    const { teamId, inviteId } = req.params;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const found = isUuid.test(inviteId) && isUuid.test(teamId)
      && await cancelInvite(teamId, inviteId, req.session.user?.user_id);
    if (!found) {
      return res.status(404).json({ success: false, message: "Invite link not found" });
    }
    res.status(200).json({ success: true, message: "Invite link cancelled" });
  } catch (error) {
    console.error("Error cancelling invite link:", error);
    res.status(500).json({ success: false, message: "Failed to cancel invite link" });
  }
});

// check an invite link before signing up (no account yet)
router.post("/validate-invite", async (req, res) => {
  try {
    const invite = await resolveInvite(req.body?.inviteToken);
    res.status(200).json({
      success: true,
      // Site invites (widget developers) have no team.
      team: invite.teamId == null ? null : {
        team_name: invite.teamName,
        team_id: invite.teamId,
      },
      accountType: invite.teamRole,
      kind: invite.kind,
      email: invite.email,
      expiresAt: invite.expiresAt.toISOString(),
    });
  } catch (error) {
    if (!(error instanceof InviteError)) console.error("Error validating invite:", error);
    res.status(error instanceof InviteError ? error.status : 400).json({
      success: false,
      message: error instanceof InviteError ? error.message : "Invalid or expired invite link"
    });
  }
});

// remove a member from a team
router.delete("/:teamId/members/:memberId", requireTeamAdmin, requireTeamMembership, async (req, res) => {
  const { teamId, memberId } = req.params;
  try {
    await getTeam(teamId); // Assert team exists
    await getUserData(memberId); // Assert user exists
    const deleteQuery = `
      UPDATE users
      SET team_id = NULL
      WHERE user_id = $1
    `
    await pool.query(deleteQuery, [memberId]);
    res.status(200).json({
      success: true,
      message: "User removed from team successfully"
    })
  } catch (error) {
    console.error("Error removing team member", error);
    res.status(500).json({
      success: false,
    });
  }
})

export default router;
