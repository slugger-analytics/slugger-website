/**
 * Utility functions for managing a user's favorite widgets.
 * Handles adding, removing, and retrieving favorite widget IDs stored in a PostgreSQL database.
 */

import crypto from "crypto";
import jwt from "jsonwebtoken";
import pool from "../db.js";
import dotenv from "dotenv";
import { createPendingDeveloper } from "./developerService.js";
import { signupTeamFields } from "../lib/accountLookup.js";
import { teamSignupLabel, TEAM_MEMBER_ROLE, roleFieldsForAssignedSeat } from "../lib/accountPermissions.js";
import { InviteError } from "../lib/teamInvite.js";
import { resolveInvite, consumeInvite } from "./inviteService.js";
import cognito from "../cognito.js";

dotenv.config();

export async function favoriteWidget(userId, widgetId) {
  const checkQuery = `
        SELECT fav_widgets_ids
        FROM users
        WHERE user_id = $1
    `;

  try {
    // Check if the widget is already in the user's favorites
    const { rows } = await pool.query(checkQuery, [userId]);

    const currentFavorites = rows[0]?.fav_widgets_ids || [];
    if (currentFavorites.includes(widgetId)) {
      return { rows, message: "Widget already exists in favorites" };
    }

    // Add the widget to the user's favorites. A null list stays null
    // under array_append, so start from an empty list.
    const result = await pool.query(
      `
        UPDATE users
        SET fav_widgets_ids = array_append(COALESCE(fav_widgets_ids, '{}'), $1)
        WHERE user_id = $2
      `,
      [widgetId, userId],
    );
    return {
      result,
      message: `Successfully added widget ${widgetId} as a favorite for user ${userId}`,
    };
  } catch (error) {
    console.error("Error favoriting widget:", error);
    throw new Error("Failed to favorite widget");
  }
}

export async function unfavoriteWidget(userId, widgetId) {
  const removeQuery = `
        UPDATE users
        SET fav_widgets_ids = array_remove(COALESCE(fav_widgets_ids, '{}'), $1)
        WHERE user_id = $2
    `;

  try {
    // Remove the widget from the user's favorites
    const result = await pool.query(removeQuery, [widgetId, userId]);
    return { result, message: "Widget unfavorited successfully" };
  } catch (error) {
    console.error("Error unfavoriting widget:", error);
    throw new Error("Failed to unfavorite widget");
  }
}

export async function getFavorites(userId) {
  const selectQuery = `
        SELECT fav_widgets_ids
        FROM users
        WHERE user_id = $1
    `;

  try {
    // Fetch the user's favorite widget IDs
    const result = await pool.query(selectQuery, [userId]);
    const data = result.rows[0]?.fav_widgets_ids || []; // Return an empty array if no favorites are found
    return data;
  } catch (error) {
    console.error("Error fetching favorite widget ids:", error);
    throw new Error("Failed to fetch favorite widget ids");
  }
}

const algorithm = 'aes-256-cbc';

function tokenKey() {
  const secret = process.env.TOKEN_SECRET;
  if (!secret || Buffer.byteLength(secret) !== 32) {
    throw new Error("TOKEN_SECRET must be 32 bytes");
  }
  return secret;
}

export function encryptToken(payload) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(algorithm, tokenKey(), iv);
  let encrypted = cipher.update(JSON.stringify(payload), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return iv.toString('hex') + ':' + encrypted;
}

export function decryptToken(token) {
  if (typeof token !== "string") {
    throw new Error("Invalid token");
  }
  const splitAt = token.indexOf(":");
  if (splitAt <= 0) {
    throw new Error("Invalid token");
  }
  const iv = Buffer.from(token.slice(0, splitAt), "hex");
  if (iv.length !== 16) {
    throw new Error("Invalid token");
  }
  const decipher = crypto.createDecipheriv(algorithm, tokenKey(), iv);
  let decrypted = decipher.update(token.slice(splitAt + 1), "hex", "utf8");
  decrypted += decipher.final("utf8");
  const payload = JSON.parse(decrypted);
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid token");
  }
  return payload;
}

export async function createUser(userData) {
  const {
    cognitoUserId,
    email,
    first,
    last,
    role,
    teamId = null,  // Default to null if not provided
    teamRole = null, // Default to null if not provided
    isAdmin = false, // Only a Team Admin invite sets this
  } = userData;

  const query = `
    INSERT INTO users (
      cognito_user_id,
      email,
      first_name,
      last_name,
      role,
      team_id,
      team_role,
      is_admin,
      fav_widgets_ids,
      created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
    RETURNING *
  `;

  const values = [
    cognitoUserId,
    email,
    first,
    last,
    role,
    teamId,
    teamRole,
    Boolean(isAdmin),
    []      // empty fav_widgets_ids array
  ];

  const result = await pool.query(query, values);
  return result.rows[0];
}

export async function signUpUserWithCognito(userData) {
  let { email, password, firstName, lastName, role, inviteToken } = userData;
  email = email.toLowerCase();

  // A person joins a team only through a verified invite, and the invite
  // (not the sign-up form) sets the account type. The request body cannot
  // name a team. An invalid invite stops the sign-up before Cognito is called.
  // A one-person invite only works for the email it was made for.
  const invite = inviteToken ? await resolveInvite(inviteToken, email) : null;
  const inviteFields = invite ? roleFieldsForAssignedSeat(invite.teamRole) : null;
  if (invite) role = TEAM_MEMBER_ROLE;
  const teamRole = inviteFields ? inviteFields.teamRole : teamSignupLabel(role);
  const invitedTeamId = invite ? invite.teamId : null;

  const params = {
    ClientId: process.env.COGNITO_APP_CLIENT_ID,
    Username: email,
    Password: password,
    UserAttributes: [
      { Name: "email", Value: email },
      { Name: "given_name", Value: firstName },
      { Name: "family_name", Value: lastName }
    ]
  };

  try {
    const cognitoResult = await cognito.signUp(params).promise();
    const cognitoUserId = cognitoResult.UserSub;

    // For widget developers, add to pending table instead of users table
    if (role === 'widget developer') {
      // Use existing createPendingDeveloper function
      await createPendingDeveloper({
        email,
        firstName,
        lastName,
        cognitoUserId
      });

      return {
        userId: null,
        cognitoUserId,
        user: null,
        isDeveloper: true
      };
    }

    // League office and site accounts stay off every team.
    // A team seat keeps the seat chosen at registration, and a verified
    // invite is the only way that seat is attached to a team here.
    // An account with a team must keep role "league" (chk_role_team_id);
    // the seat is stored in team_role.
    const untrustedTeam = signupTeamFields();
    if (invite) await consumeInvite(invite.inviteId, null);
    const newUser = await createUser({
      cognitoUserId,
      email,
      first: firstName,
      last: lastName,
      role: invitedTeamId ? TEAM_MEMBER_ROLE : role,
      teamId: invitedTeamId ?? untrustedTeam.teamId,
      teamRole: teamRole ?? untrustedTeam.teamRole,
      isAdmin: inviteFields?.isAdmin ?? false,
    });

    return {
      userId: newUser.user_id,
      cognitoUserId,
      user: newUser,
      isDeveloper: false
    };
  } catch (error) {
    if (error instanceof InviteError) throw error;
    throw new Error(`Cognito signup failed: ${error.message}`);
  }
}

export async function updateUser({
  id,
  first,
  last
}) {
  const updates = [];
  const values = [];
  let index = 1;

  // Dynamically construct query based on which parameters are defined
  if (first !== undefined) {
    if (first.length <= 0 || first.length > 50) {
      throw new Error('First name must be between 0 and 50 characters');
    }
    updates.push(`first_name = $${index++}`);
    values.push(first);
  }
  if (last !== undefined) {
    if (last.length <= 0 || last.length > 50) {
      throw new Error('Last name must be between 0 and 50 characters');
    }
    updates.push(`last_name = $${index++}`);
    values.push(last);
  }

  values.push(id);

  const editQuery = `
        UPDATE users
        SET ${updates.join(", ")}
        WHERE user_id = $${index}
        RETURNING *
    `;

  try {
    if (updates.length > 0) {
      await pool.query(editQuery, values);
      return;
    }
  } catch (error) {
    console.error("Error updating user:", error);
    throw new Error("Failed to update user");
  }
}

export async function getUserRole(userId) {
  const query = `
    SELECT role
    FROM users
    WHERE user_id = $1
  `;

  try {
    const result = await pool.query(query, [userId]);

    if (result.rowCount === 0) {
      return null;
    }

    return result.rows[0].role;
  } catch (error) {
    console.error('Error fetching user role:', error);
    throw new Error('Failed to fetch user role');
  }
}

export async function deleteUser(userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get user information before deletion
    const userResult = await client.query(
      'SELECT email, cognito_user_id FROM users WHERE user_id = $1',
      [userId]
    );

    if (userResult.rowCount === 0) {
      throw new Error('User not found');
    }

    const { email, cognito_user_id } = userResult.rows[0];

    // Delete user from database
    await client.query('DELETE FROM users WHERE user_id = $1', [userId]);

    // Delete user from Cognito
    try {
      await cognito.adminDeleteUser({
        UserPoolId: process.env.COGNITO_USER_POOL_ID,
        Username: email.toLowerCase()
      }).promise();
    } catch (cognitoError) {
      // Log the error but don't fail the transaction if user doesn't exist in Cognito
      if (cognitoError.code !== 'UserNotFoundException') {
        throw new Error(`Failed to delete user from Cognito: ${cognitoError.message}`);
      }
      console.warn(`User ${email} not found in Cognito during deletion`);
    }

    await client.query('COMMIT');
    return {
      success: true,
      message: 'User deleted successfully',
      email
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

