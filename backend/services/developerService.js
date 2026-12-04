import pool from "../db.js";
import { generateApiKeyForUser } from "./widgetService.js";
import { sendApiKeyEmail } from "./emailService.js";
import cognito from "../cognito.js";

export async function disableCognitoAccount(email) {
  try {
    // Disable developer account
    await cognito.adminDisableUser({
      UserPoolId: process.env.COGNITO_USER_POOL_ID,
      Username: email.toLowerCase()
    }).promise();
  } catch (error) {
    throw new Error(`Failed to disable Cognito account: ${error.message}`);
  }
}

/**
 * Sets up a widget developer who joined through a website admin's invite
 * link: the link is the approval, so they get an API key straight away,
 * emailed the same way as an approval. The email is best-effort.
 */
export async function activateInvitedDeveloper(userId, email) {
  const apiKey = await generateApiKeyForUser(userId, email);
  let emailSent = true;
  try {
    await sendApiKeyEmail(email, apiKey);
  } catch (emailError) {
    emailSent = false;
    console.error(`[developerService] activateInvitedDeveloper — API key email failed for ${email}:`, emailError);
  }
  return { emailSent };
}

export async function getAllApprovedWidgets() {
  const result = await pool.query(`
    SELECT widget_id, widget_name, visibility, status
    FROM widgets
    WHERE status = 'approved'
    ORDER BY widget_name ASC
  `);
  return result.rows;
}

export async function getAllDevelopersWithWidgets() {
  const client = await pool.connect();
  try {
    // Fetch all widget developers with their widgets
    const result = await client.query(`
      SELECT
        u.user_id,
        u.email,
        u.first_name,
        u.last_name,
        json_agg(
          json_build_object(
            'widget_id', w.widget_id,
            'widget_name', w.widget_name,
            'visibility', w.visibility,
            'status', w.status,
            'role', uw.role,
            'teams', (
              SELECT json_agg(
                json_build_object(
                  'team_id', t.team_id,
                  'team_name', t.team_name
                )
              )
              FROM widget_team_access wta
              JOIN team t ON wta.team_id = t.team_id
              WHERE wta.widget_id = w.widget_id
            )
          ) ORDER BY w.created_at DESC
        ) FILTER (WHERE w.widget_id IS NOT NULL) as widgets
      FROM users u
      LEFT JOIN user_widget uw ON u.user_id = uw.user_id
      LEFT JOIN widgets w ON uw.widget_id = w.widget_id
      WHERE u.role = 'widget developer'
      GROUP BY u.user_id, u.email, u.first_name, u.last_name
      ORDER BY u.created_at DESC
    `);

    return result.rows;
  } finally {
    client.release();
  }
}

export async function updateDeveloperWidgetRole(userId, widgetId, role) {
  const result = await pool.query(
    `
      UPDATE user_widget
      SET role = $3
      WHERE user_id = $1 AND widget_id = $2
      RETURNING user_id, widget_id, role
    `,
    [userId, widgetId, role],
  );
  return result.rows[0] || null;
}