/**
 * Permission Guards - Role-based authorization middleware
 * Provides middleware functions to check user roles and permissions
 */

import pool from "../db.js";
import { resolveAccountSeat, permissionsForSeat, SEATS } from "../lib/accountPermissions.js";

/**
 * Middleware to refresh user's is_admin status from database
 * Ensures session always has current is_admin value
 */
export const refreshUserAdminStatus = async (req, res, next) => {
  if (!req.session?.user?.user_id) {
    return next();
  }

  try {
    const result = await pool.query(
      'SELECT role, is_admin, team_role, team_id FROM users WHERE user_id = $1',
      [req.session.user.user_id]
    );

    if (result.rows.length > 0) {
      const dbIsAdmin = result.rows[0].is_admin;
      const dbTeamRole = result.rows[0].team_role;
      const dbRole = result.rows[0].role;
      const dbTeamId = result.rows[0].team_id;
      
      // Only update if values have changed
      if (
        req.session.user.is_admin !== dbIsAdmin ||
        req.session.user.team_role !== dbTeamRole ||
        req.session.user.role !== dbRole ||
        req.session.user.team_id !== dbTeamId
      ) {
        req.session.user.is_admin = dbIsAdmin;
        req.session.user.team_role = dbTeamRole;
        req.session.user.role = dbRole;
        req.session.user.team_id = dbTeamId;
        
        // Save the session to persist changes
        req.session.save((err) => {
          if (err) console.error('Error saving session after admin status refresh:', err);
        });
      }
    }
  } catch (error) {
    console.error('Error refreshing user admin status:', error);
  }

  next();
};

/**
 * Middleware to require admin privileges
 * Checks if the authenticated user has role = 'admin'
 */
export const requireSiteAdmin = (req, res, next) => {
  if (resolveAccountSeat(req.session?.user) === SEATS.WEBSITE_ADMIN) {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: "Site admin privileges required"
  });
};

/**
 * Middleware to require team admin privileges
 * Checks if the authenticated user has attribute is_admin = true
 */
export const requireTeamAdmin = (req, res, next) => {
  console.log("requireTeamAdmin check:", {
    is_admin: req.session?.user?.is_admin,
    user_id: req.session?.user?.user_id,
    full_user: req.session?.user
  });
  // Website admins may manage any team, as they could before account seats.
  const seat = resolveAccountSeat(req.session?.user);
  if (seat === SEATS.TEAM_ADMIN || seat === SEATS.WEBSITE_ADMIN) {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: "Team admin privileges required"
  });
};

/**
 * Middleware for team invite links: team admins (own team), and website
 * admins and League Office (any team; requireTeamMembership checks which).
 */
export const requireInviter = (req, res, next) => {
  if (permissionsForSeat(resolveAccountSeat(req.session?.user)).invites) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Only team admins, League Office and website admins can manage invite links",
  });
};

/**
 * Middleware to require authentication (any logged-in user)
 */
export const requireAuth = (req, res, next) => {
  if (!req.session?.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required"
    });
  }

  next();
};
