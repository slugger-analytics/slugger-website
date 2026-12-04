import { Router } from "express";
import pkg from "aws-sdk";
import dotenv from "dotenv";
import pool from "../db.js";
import {
  decryptToken,
  encryptToken,
  favoriteWidget,
  getFavorites,
  unfavoriteWidget,
  createUser,
  signUpUserWithCognito,
  updateUser,
  deleteUser,
  getUserRole,
} from "../services/userService.js";
import { getUserData } from "../services/widgetService.js";
import { validationMiddleware } from "../middleware/validation-middleware.js";
import { generateTokenSchema } from "../validators/schemas.js";
import {
  consumePasswordResetOtp,
  requestPasswordReset,
  verifyPasswordResetOtp,
} from "../services/passwordResetService.js";
import {
  GENERIC_INVALID_CODE_MESSAGE,
  GENERIC_RESET_REQUEST_MESSAGE,
} from "../lib/passwordReset.js";
import { requireAuth, requireSiteAdmin } from "../middleware/permission-guards.js";
import { resolveViewedUserId } from "../lib/accountLookup.js";
import { tokenRequestMatchesSession } from "../lib/widgetAccess.js";
import { userHasWidgetAccess } from "../middleware/widget-access-guard.js";
import { tokenMatchesRequestedWidget } from "../lib/widgetAccess.js";
import { shouldBlockLoginForPendingDeveloper } from "../lib/accountApproval.js";
import jwt from "jsonwebtoken";
import { recordSignIn, recordSignUp } from "../services/activityService.js";
import { inviteDecisionFor, InviteError } from "../lib/teamInvite.js";
import { resolveInvite, consumeInvite } from "../services/inviteService.js";
import { activateInvitedDeveloper } from "../services/developerService.js";

dotenv.config();
const { CognitoIdentityServiceProvider } = pkg;
const cognito = new CognitoIdentityServiceProvider({
  region: "us-east-2",
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
});
const JWT_SECRET = process.env.JWT_SECRET;
const COGNITO_USER_POOL_ID = process.env.COGNITO_USER_POOL_ID;
const router = Router();

/**
 * GET /users
 * Retrieve user data by ID.
 */
router.get("/", requireAuth, async (req, res) => {
  const sessionUserId = req.session?.user?.user_id;
  const requestedId = req.body?.id ?? req.query?.id;
  let id;
  try {
    id = resolveViewedUserId({
      role: req.session?.user?.role,
      sessionUserId,
      requestedId,
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message,
    });
  }
  try {
    const user = await getUserData(id);
    res.status(200).json({
      success: true,
      message: "User data retrieved successfully",
      data: user,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

/**
 * POST /sign-up
 * Register a new user.
 */
router.post("/sign-up", async (req, res) => {
  try {
    const { role, inviteToken } = req.body;

    // Sign-up without an invite link only makes Public Access accounts.
    // Every other account type comes from an invite link made by an admin:
    // team links (team admins and website admins) and site links for
    // widget developers (website admins). With a link, the link sets the
    // account type and the role sent here is ignored.
    if (!inviteToken && role !== "public") {
      res.status(400).json({
        success: false,
        message: "Sign-up makes Public Access accounts. Other account types need an invite link from an admin."
      });
      return;
    }

    const result = await signUpUserWithCognito(req.body);
    await recordSignUp(result.user ?? { email: req.body.email, role });
    res.status(200).json({
      success: true,
      message: "User registered successfully",
      userId: result.userId,
      data: result.user
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message || "Error registering user"
    });
  }
});

/**
 * POST /sign-in
 * Authenticate a user.
 */
router.post("/sign-in", async (req, res) => {
  let { email, password, inviteToken } = req.body;
  email = email.toLowerCase();
  let inviteAccepted = false;
  let inviteTeamName = null;
  let inviteAccountType = null;
  const params = {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: process.env.COGNITO_APP_CLIENT_ID,
    AuthParameters: { USERNAME: email, PASSWORD: password },
  };
  try {
    const authResult = await cognito.initiateAuth(params).promise();
    const { AccessToken, IdToken, RefreshToken } =
      authResult.AuthenticationResult;

    const query = "SELECT * FROM users WHERE email = $1";
    let dbResult = await pool.query(query, [email]);

    let user;
    if (dbResult.rows.length === 0) {
      // User authenticated with Cognito but doesn't exist in DB
      // Check if they're a pending developer first
      const pendingCheck = await pool.query(
        'SELECT * FROM pending_developers WHERE email = $1',
        [email]
      );

      if (
        shouldBlockLoginForPendingDeveloper({
          userExists: false,
          pendingDeveloperExists: pendingCheck.rows.length > 0,
        })
      ) {
        // This is a pending developer - they should not login until approved
        return res.status(403).json({
          success: false,
          message: "Your developer account is pending approval. Please wait for admin confirmation.",
        });
      }

      // Not a pending developer - auto-create with default role
      console.log(`Auto-creating user for ${email} after successful Cognito auth`);

      // Get user details from Cognito
      const cognitoUser = await cognito.getUser({ AccessToken }).promise();
      const firstName = cognitoUser.UserAttributes.find(attr => attr.Name === 'given_name')?.Value || '';
      const lastName = cognitoUser.UserAttributes.find(attr => attr.Name === 'family_name')?.Value || '';
      const cognitoUserId = cognitoUser.Username;

      // Create user in database
      user = await createUser({
        cognitoUserId,
        email,
        first: firstName,
        last: lastName,
        role: 'user' // Default role
      });

      console.log(`User created successfully: ${user.user_id}`);
      await recordSignUp(user);
    } else {
      user = dbResult.rows[0];
    }

    if (inviteToken) {
      let invite;
      try {
        // A one-person invite only works for the email it was made for.
        invite = await resolveInvite(inviteToken, email);
      } catch (inviteError) {
        if (!(inviteError instanceof InviteError)) throw inviteError;
        return res.status(inviteError.status || 400).json({
          success: false,
          message: inviteError.message,
        });
      }
      inviteTeamName = invite.teamName;
      inviteAccountType = invite.teamRole;

      const decision = inviteDecisionFor(user, invite);
      if (!decision.ok) {
        return res.status(decision.status).json({
          success: false,
          message: decision.message,
        });
      }

      if (!decision.alreadyOnTeam && decision.fields.role === "widget developer") {
        // A website admin's link is the approval: set up the API key first,
        // the same way approving a developer does.
        try {
          await activateInvitedDeveloper(user.user_id, user.email);
        } catch (keyError) {
          console.error("Error setting up invited developer:", keyError);
          return res.status(500).json({
            success: false,
            message: "We couldn't set up your developer account. Try again or contact a website admin.",
          });
        }
      }

      if (!decision.alreadyOnTeam) {
        // Use up the invite and join the team together, so a one-person
        // invite can't be used twice by two sign-ins at the same moment.
        // chk_role_team_id: an account with a team must have role 'league';
        // the account type the invite names goes in team_role.
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await consumeInvite(invite.inviteId, user.user_id, client);
          const invitedUserResult = await client.query(
            `
              UPDATE users
              SET team_id = $1, role = $2, team_role = $3, is_admin = $4
              WHERE user_id = $5
              RETURNING *
            `,
            [invite.teamId, decision.fields.role, decision.fields.teamRole, decision.fields.isAdmin, user.user_id],
          );
          await client.query("COMMIT");
          user = invitedUserResult.rows[0];
        } catch (joinError) {
          await client.query("ROLLBACK").catch(() => {});
          if (!(joinError instanceof InviteError)) throw joinError;
          return res.status(joinError.status).json({ success: false, message: joinError.message });
        } finally {
          client.release();
        }
      }
      inviteAccepted = invite.teamId == null
        ? decision.alreadyOnTeam || user.role === decision.fields?.role
        : `${user.team_id}` === `${invite.teamId}`;
    }

    req.session.user = user; // IMPORTANT stores session in req body
    await recordSignIn(user);

    // Set accessToken as HTTP cookie for widget authentication
    // This enables widgets on the same domain to authenticate via cookies
    const isProduction = process.env.NODE_ENV === 'production';
    const isLocalDev = process.env.LOCAL_DEV === 'true';
    const useSecureCookies = isProduction && !isLocalDev;

    res.cookie('accessToken', AccessToken, {
      httpOnly: true,
      secure: useSecureCookies,
      sameSite: useSecureCookies ? 'none' : 'lax',
      maxAge: authResult.AuthenticationResult.ExpiresIn * 1000, // Convert seconds to milliseconds
      path: '/', // Available to all routes including /widgets/*
      ...(useSecureCookies && { domain: '.alpb-analytics.com' }), // Share cookie across subdomains (www, api)
    });

    // Set user name cookie for widgets to display user's name
    const fullName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email;
    res.cookie('sluggerUserName', fullName, {
      httpOnly: false, // Allow JavaScript access for display purposes
      secure: useSecureCookies,
      sameSite: useSecureCookies ? 'none' : 'lax',
      maxAge: authResult.AuthenticationResult.ExpiresIn * 1000,
      path: '/',
      ...(useSecureCookies && { domain: '.alpb-analytics.com' }), // Share cookie across subdomains (www, api)
    });

    res.status(200).json({
      success: true,
      message: "Login successful",
      data: {
        authData: {
          accessToken: AccessToken,
          idToken: IdToken,
          refreshToken: RefreshToken,
          expiresIn: authResult.AuthenticationResult.ExpiresIn // Token expiry in seconds (typically 3600)
        },
        user: {
          email: user.email,
          first: user.first_name,
          last: user.last_name,
          role: user.role,
          id: user.user_id,
          teamId: user.team_id,
          teamRole: user.team_role,
          is_admin: user.is_admin
        },
        inviteAccepted,
        inviteTeamName,
        inviteAccountType,
      },
    });
  } catch (error) {
    console.error('Sign-in error:', error);

    // Handle specific Cognito authentication errors
    if (error.code === 'NotAuthorizedException' || error.code === 'UserNotFoundException') {
      return res.status(401).json({
        success: false,
        message: "Incorrect username or password",
      });
    }

    // Handle other authentication-related errors
    if (error.code === 'UserNotConfirmedException') {
      return res.status(403).json({
        success: false,
        message: "User account is not confirmed",
      });
    }

    if (error.code === 'PasswordResetRequiredException') {
      return res.status(403).json({
        success: false,
        message: "Password reset required",
      });
    }

    if (error.code === 'ECONNREFUSED') {
      return res.status(503).json({
        success: false,
        message: "Local database is not running. Start it with: npm run db:local:start",
      });
    }

    // Generic server error for other issues
    res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
});

/**
 * POST /refresh-token
 * Refresh access tokens using refresh token
 */
router.post('/refresh-token', async (req, res) => {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    return res.status(400).json({
      success: false,
      message: "Refresh token is required"
    });
  }

  const params = {
    AuthFlow: "REFRESH_TOKEN_AUTH",
    ClientId: process.env.COGNITO_APP_CLIENT_ID,
    AuthParameters: {
      REFRESH_TOKEN: refreshToken
    }
  };

  try {
    const authResult = await cognito.initiateAuth(params).promise();
    const { AccessToken, IdToken, ExpiresIn } = authResult.AuthenticationResult;

    // Update accessToken cookie with refreshed token
    const isProduction = process.env.NODE_ENV === 'production';
    const isLocalDev = process.env.LOCAL_DEV === 'true';
    const useSecureCookies = isProduction && !isLocalDev;

    res.cookie('accessToken', AccessToken, {
      httpOnly: true,
      secure: useSecureCookies,
      sameSite: useSecureCookies ? 'none' : 'lax',
      maxAge: ExpiresIn * 1000,
      path: '/',
      ...(useSecureCookies && { domain: '.alpb-analytics.com' }), // Share cookie across subdomains (www, api)
    });

    // Note: Cognito doesn't return a new refresh token on refresh
    res.status(200).json({
      success: true,
      message: "Token refreshed successfully",
      data: {
        accessToken: AccessToken,
        idToken: IdToken,
        expiresIn: ExpiresIn
      }
    });
  } catch (error) {
    console.error('Token refresh error:', error);

    if (error.code === 'NotAuthorizedException') {
      return res.status(401).json({
        success: false,
        message: "Refresh token is invalid or expired. Please login again."
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to refresh token"
    });
  }
});

function clearLoginCookies(res) {
  const useSecureCookies = process.env.NODE_ENV === 'production' && process.env.LOCAL_DEV !== 'true';
  const base = {
    path: '/',
    secure: useSecureCookies,
    sameSite: useSecureCookies ? 'none' : 'lax',
  };
  res.clearCookie('connect.sid', { ...base, httpOnly: true });
  res.clearCookie('accessToken', { ...base, httpOnly: true });
  res.clearCookie('sluggerUserName', { ...base, httpOnly: false });
}

router.post('/logout', async (req, res) => {
  try {
    // If there's no data in the session, nothing to do
    if (!req.session || !req.session.user) {
      clearLoginCookies(res);
      return res.status(200).json({
        success: true,
        message: 'Already logged out'
      });
    }

    // Destroy the session in database
    req.session.destroy((err) => {
      if (err) {
        console.error('Session destruction error:', err);
        return res.status(500).json({ error: 'Failed to complete logout' });
      }

      clearLoginCookies(res);

      res.status(200).json({
        success: true,
        message: 'Successfully logged out'
      });
    });

  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error during logout'
    });
  }
});

/**
 * PATCH /users/:userId/add-favorite
 * Add a widget to a user's favorites.
 */
router.patch("/add-favorite", requireAuth, async (req, res) => {
  const userId = req.session?.user?.user_id;
  const widgetId = parseInt(req.body.widgetId);
  try {
    const result = await favoriteWidget(userId, widgetId);
    res.status(201).json({
      success: true,
      message: "Widget added to favorites",
      data: result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

/**
 * PATCH /users/:userId/remove-favorite
 * Remove a widget from a user's favorites.
 */
router.patch("/remove-favorite", requireAuth, async (req, res) => {
  const userId = req.session?.user?.user_id;
  const widgetId = parseInt(req.body.widgetId);
  try {
    const result = await unfavoriteWidget(userId, widgetId);
    res.status(200).json({
      success: true,
      message: "Widget removed from favorites",
      data: result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

/**
 * GET /users/:userId/favorite-widgets
 * Retrieve a user's favorite widgets.
 */
router.get("/favorite-widgets", requireAuth, async (req, res) => {
  const userId = req.session?.user?.user_id;
  try {
    const favorites = await getFavorites(userId);
    res.status(200).json({
      success: true,
      message: "Favorites retrieved successfully",
      data: favorites,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

/**
 * POST /widget-token
 * Issue a short-lived (5-minute) signed JWT for the currently logged-in user.
 * WidgetFrame calls this endpoint, then passes the token to an embedded widget
 * via postMessage (SLUGGER_AUTH.bootstrapToken).  The widget's own backend can
 * then call GET /api/users/me with "Authorization: Bearer <token>" to verify
 * the user's identity without ever touching the URL or a long-lived credential.
 */
router.post('/widget-token', requireAuth, (req, res) => {
  const u = req.session.user;
  const secret = process.env.TOKEN_SECRET;
  if (!secret) {
    return res.status(500).json({ success: false, message: 'Server misconfiguration: TOKEN_SECRET not set' });
  }

  const token = jwt.sign(
    { userId: u.user_id, email: u.email, role: u.role, teamId: u.team_id },
    secret,
    { expiresIn: '5m', algorithm: 'HS256' }
  );

  return res.json({ success: true, data: { token } });
});

/**
 * GET /me
 * Validate a widget bootstrap token and return the user's profile.
 * Called by a widget's OWN backend – not by the browser directly.
 *
 * Request:  Authorization: Bearer <widget-token>
 * Response: { id, email, firstName, lastName, role, teamId }
 *
 * The token is the short-lived JWT issued by POST /widget-token.  It expires
 * after 5 minutes, so replay attacks have a very small window.
 */
router.get('/me', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authorization: Bearer <token> header required' });
  }

  const token = authHeader.slice(7);
  const secret = process.env.TOKEN_SECRET;

  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });

    // Fetch fresh data from DB in case role/team changed since token was issued
    const result = await pool.query(
      'SELECT user_id, email, first_name, last_name, role, team_id, team_role, is_admin FROM users WHERE user_id = $1',
      [payload.userId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const u = result.rows[0];
    return res.json({
      success: true,
      data: {
        id:        u.user_id,
        email:     u.email,
        firstName: u.first_name,
        lastName:  u.last_name,
        role:      u.role,
        teamId:    u.team_id,
        teamRole:  u.team_role,
        isAdmin:   u.is_admin,
      },
    });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Bootstrap token expired – request a new one' });
    }
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ success: false, message: 'Invalid bootstrap token' });
    }
    console.error('/me error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

/**
 * POST /bootstrap
 * Exchange a Cognito AccessToken (passed as ?slugger_token= in the URL) for a
 * server session. The token is validated by calling Cognito's GetUser; the
 * returned profile is UPSERTed into the local users table so the caller gets a
 * fully-fledged session without going through the normal email/password flow.
 */
router.post('/bootstrap', async (req, res) => {
  const { token } = req.body;

  if (!token) {
    return res.status(400).json({ success: false, message: 'token is required' });
  }

  try {
    const cognitoUser = await cognito.getUser({ AccessToken: token }).promise();

    const attrs = cognitoUser.UserAttributes;
    const get = (name) => attrs.find((a) => a.Name === name)?.Value ?? '';

    const email         = get('email').toLowerCase();
    const firstName     = get('given_name');
    const lastName      = get('family_name');
    const cognitoUserId = cognitoUser.Username;

    if (!email) {
      return res.status(400).json({ success: false, message: 'Cognito profile is missing email' });
    }

    const upsertQuery = `
      INSERT INTO users
        (cognito_user_id, email, first_name, last_name, role, is_admin, fav_widgets_ids, created_at)
      VALUES ($1, $2, $3, $4, 'user', false, '{}', NOW())
      ON CONFLICT (email) DO UPDATE
        SET first_name      = EXCLUDED.first_name,
            last_name       = EXCLUDED.last_name,
            cognito_user_id = EXCLUDED.cognito_user_id
      RETURNING *
    `;

    const result = await pool.query(upsertQuery, [cognitoUserId, email, firstName, lastName]);
    const user = result.rows[0];

    req.session.user = user;
    await recordSignIn(user);

    const isProduction     = process.env.NODE_ENV === 'production';
    const isLocalDev       = process.env.LOCAL_DEV === 'true';
    const useSecureCookies = isProduction && !isLocalDev;
    const cookieTTL        = 60 * 60 * 1000; 
    const cookieOpts = {
      httpOnly: true,
      secure: useSecureCookies,
      sameSite: useSecureCookies ? 'none' : 'lax',
      maxAge: cookieTTL,
      path: '/',
    };

    res.cookie('accessToken', token, cookieOpts);

    const fullName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email;
    res.cookie('sluggerUserName', fullName, { ...cookieOpts, httpOnly: false });

    return res.status(200).json({
      success: true,
      message: 'Bootstrap successful',
      data: {
        user: {
          id:       user.user_id,
          email:    user.email,
          first:    user.first_name,
          last:     user.last_name,
          role:     user.role,
          teamId:   user.team_id,
          teamRole: user.team_role,
          is_admin: user.is_admin,
        },
      },
    });
  } catch (error) {
    if (error.code === 'NotAuthorizedException' || error.code === 'UserNotFoundException') {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }
    console.error('Bootstrap error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

router.post("/validate-session", requireAuth, async (req, res) => {
  res.status(200).json({
    success: true,
    message: "Session is valid"
  })
});

router.post("/generate-token", requireAuth, validationMiddleware(generateTokenSchema), async (req, res) => {
  const { userId, publicWidgetId } = req.body;
  try {
    if (!tokenRequestMatchesSession(req.session.user.user_id, userId)) {
      return res.status(403).json({
        success: false,
        message: "Invalid session"
      });
    }

    const sessionIdRes = await pool.query(
      "SELECT sid FROM session WHERE (sess->'user'->>'user_id')::int = $1",
      [userId]
    );

    if (sessionIdRes.rowCount === 0) {
      return res.status(403).json({
        success: false,
        message: "Invalid session"
      });
    }

    const sessionId = sessionIdRes.rows[0].sid;

    const widgetRes = await pool.query(
      "SELECT widget_id, public_id, visibility FROM widgets WHERE public_id = $1",
      [publicWidgetId]
    );

    if (widgetRes.rowCount === 0) {
      return res.status(403).json({
        success: false,
        message: "Widget not found",
      })
    }

    const allowed = await userHasWidgetAccess(req.session.user, widgetRes.rows[0]);
    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    const token = encryptToken({
      userId,
      publicWidgetId,
      sessionId
    })
    res.json({
      success: true,
      message: "Token generated successfully",
      data: {
        token,
      }
    })
    res.status(200);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error generating token " + error.message
    });
  }
})

/**
 * POST /validate-token
 * Widget backends call this with the alpb_token from the iframe URL.
 * Does not use the caller's browser session.
 */
router.post("/validate-token", async (req, res) => {
  const { alpb_token: alpbToken, widget_id: widgetId } = req.body ?? {};
  if (!alpbToken || widgetId == null || widgetId === "") {
    return res.status(400).json({
      success: false,
      message: "alpb_token and widget_id are required",
    });
  }

  let payload;
  try {
    payload = decryptToken(alpbToken);
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid token",
    });
  }

  const { userId, publicWidgetId, sessionId } = payload;
  if (!userId || !publicWidgetId || !sessionId) {
    return res.status(401).json({
      success: false,
      message: "Invalid token",
    });
  }

  try {
    const requested = String(widgetId);
    const widgetRes = await pool.query(
      `SELECT widget_id, public_id, visibility
       FROM widgets
       WHERE public_id = $1 OR widget_id::text = $1`,
      [requested]
    );
    const widget =
      widgetRes.rows.find((row) => String(row.public_id) === requested) ??
      widgetRes.rows.find((row) => String(row.widget_id) === requested);

    if (!widget) {
      return res.status(404).json({
        success: false,
        message: "Widget not found",
      });
    }

    if (!tokenMatchesRequestedWidget(publicWidgetId, widget)) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    const sessionRes = await pool.query(
      `SELECT 1 FROM session
       WHERE sid = $1 AND (sess->'user'->>'user_id')::int = $2`,
      [sessionId, userId]
    );
    if (sessionRes.rowCount === 0) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    const userRes = await pool.query(
      "SELECT user_id, role, team_id FROM users WHERE user_id = $1",
      [userId]
    );
    if (userRes.rowCount === 0) {
      return res.status(401).json({
        success: false,
        message: "Invalid token",
      });
    }

    const allowed = await userHasWidgetAccess(userRes.rows[0], widget);
    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Access granted",
    });
  } catch (error) {
    console.error("validate-token error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
});

router.get('/search', requireSiteAdmin, async (req, res) => {
  try {
    const { email } = req.query;

    const query = `
      SELECT user_id, email
      FROM users
      WHERE email = $1
    `;

    const result = await pool.query(query, [email]);

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: `Internal error: ${error.message}`
    });
  }
});

router.post('/send-password-reset-email', async (req, res) => {
  try {
    const { email } = req.body;
    const result = await requestPasswordReset(email);
    return res.json(result);
  } catch (error) {
    if (error.status === 400) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
    console.error('Password reset email error:', error);
    return res.json({
      success: true,
      message: GENERIC_RESET_REQUEST_MESSAGE,
    });
  }
});

router.post('/verify-password-reset-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;
    const result = await verifyPasswordResetOtp(email, otp);
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : GENERIC_INVALID_CODE_MESSAGE,
    });
  }
});

router.post('/reset-password', async (req, res) => {
  try {
    const { email, password, otp } = req.body;

    if (!email || !password || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Email, password, and reset code are required',
      });
    }

    const verified = await consumePasswordResetOtp(email, otp);

    try {
      await cognito.adminSetUserPassword({
        Password: password,
        UserPoolId: COGNITO_USER_POOL_ID,
        Username: verified.cognitoUserId,
        Permanent: true,
      }).promise();
    } catch (cognitoError) {
      console.error('Cognito Password Reset Error:', cognitoError);

      if (cognitoError.code === 'NotAuthorizedException' || cognitoError.code === 'InvalidPasswordException') {
        return res.status(400).json({
          success: false,
          message: 'Password does not meet requirements',
        });
      }

      return res.status(500).json({
        success: false,
        message: 'Failed to reset password',
      });
    }

    await verified.clearToken();

    return res.status(200).json({
      success: true,
      message: 'Password reset successful',
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        success: false,
        message: error.message,
      });
    }
    console.error('Password Reset Error:', error);
    return res.status(500).json({
      success: false,
      message: GENERIC_INVALID_CODE_MESSAGE,
    });
  }
});

router.patch('/', requireAuth, async (req, res) => {
  const { first, last } = req.body;

  try {
    const id = req.session?.user?.user_id;

    // Ensure target user exists
    const selectUserById = `
      SELECT *
      FROM USERS
      WHERE user_id = $1
    `
    const targetUserRes = await pool.query(selectUserById, [id]);
    if (targetUserRes.rowCount === 0) {
      res.status(404).json({
        success: false,
        message: "User not found",
      });
      return;
    }

    await updateUser({
      id,
      first,
      last
    });

    res.status(200).json({
      success: true,
      message: "User updated successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: `Internal error: ${error.message}`,
    });
  }
})

/**
 * DELETE /users
 * Delete a user account.
 *
 * Rules:
 * - All authenticated users can delete their own account (no userId parameter)
 * - Site admins can delete other users' accounts by providing userId parameter
 * - Non-admins cannot delete other users' accounts
 * - Site admins cannot delete other site admin accounts
 * - Site admins can delete their own account if no userId parameter is provided
 */
router.delete('/', requireAuth, async (req, res) => {
  try {
    const currentUserId = req.session?.user?.user_id;
    const currentUserRole = req.session?.user?.role;
    const isSiteAdmin = currentUserRole === 'admin';

    // Get the target user ID from query parameter (optional)
    const targetUserId = req.query.userId ? parseInt(req.query.userId) : currentUserId;

    // If user is not an admin and trying to delete someone else's account, deny
    if (!isSiteAdmin && targetUserId !== currentUserId) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to delete other users'
      });
    }

    // If admin is trying to delete another user, check if target is also an admin
    if (isSiteAdmin && targetUserId !== currentUserId) {
      const targetUserRole = await getUserRole(targetUserId);

      if (targetUserRole === null) {
        return res.status(404).json({
          success: false,
          message: 'Target user not found'
        });
      }

      // Site admins cannot delete other site admin accounts
      if (targetUserRole === 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Site admins cannot delete other site admin accounts'
        });
      }
    }

    // Proceed with deletion
    const result = await deleteUser(targetUserId);

    // If user deleted their own account, destroy the session before sending response
    if (targetUserId === currentUserId) {
      req.session.destroy((err) => {
        if (err) {
          console.error('Session destruction error after account deletion:', err);
          return res.status(500).json({
            success: false,
            message: `Internal error: Failed to destroy session: ${err.message}`
          });
        }

        // Clear the session cookie
        res.clearCookie('connect.sid', {
          path: '/',
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'none'
        });

        // Send response after session is destroyed and cookie is cleared
        res.status(200).json({
          success: true,
          message: result.message,
          data: {
            email: result.email,
            deletedSelf: true
          }
        });
      });
    } else {
      // Admin deleting another user - no session cleanup needed, send response immediately
      res.status(200).json({
        success: true,
        message: result.message,
        data: {
          email: result.email,
          deletedSelf: false
        }
      });
    }
  } catch (error) {
    console.error('Error deleting user:', error);
    res.status(500).json({
      success: false,
      message: `Internal error: ${error.message}`
    });
  }
});


export default router;
