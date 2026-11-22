/**
 * Site Activity: sign-in and sign-up monitoring for website admins.
 *
 * GET /api/activity/summary   totals, change from the previous period, chart series, seat breakdown
 * GET /api/activity/events    individual sign-ins and sign-ups, newest first
 * GET /api/activity/accounts  every account with its last sign-in
 *
 * Query: from, to (ISO dates), bucket (day|week|month), events (sign_in,sign_up),
 * seat (comma list), teamId, q (name or email), status (accounts only), limit, offset.
 */

import { Router } from "express";
import { requireSiteAdmin } from "../middleware/permission-guards.js";
import { parseActivityFilters } from "../lib/activityFilters.js";
import {
  getActivitySummary,
  getActivityEvents,
  getActivityAccounts,
} from "../services/activityService.js";

const router = Router();

function handler(load) {
  return async (req, res) => {
    try {
      const data = await load(parseActivityFilters(req.query));
      res.json({ success: true, data });
    } catch (error) {
      console.error("[activity]", error);
      res.status(500).json({ success: false, message: "Could not load site activity" });
    }
  };
}

router.get("/summary", requireSiteAdmin, handler(getActivitySummary));
router.get("/events", requireSiteAdmin, handler(getActivityEvents));
router.get("/accounts", requireSiteAdmin, handler(getActivityAccounts));

export default router;
