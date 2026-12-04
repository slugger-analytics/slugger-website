import { Router } from "express";
import {
  getAllDevelopersWithWidgets,
  getAllApprovedWidgets,
  updateDeveloperWidgetRole,
} from "../services/developerService.js";
import { requireSiteAdmin } from "../middleware/permission-guards.js";
import { mapApprovalServiceError } from "../lib/accountApproval.js";
import { isAssignableWidgetRole } from "../lib/widgetAssignment.js";

const router = Router();

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Central service error handler. Logs the full error internally and sends a
 * sanitized 500 to the client.
 */
function handleServiceError(error, res, context) {
  const known = mapApprovalServiceError(error);
  if (known) {
    console.warn(`[developers] ${context} — ${known.message}`);
    return res.status(known.status).json({ success: false, message: known.message });
  }
  console.error(`[developers] ${context} — unexpected error:`, error);
  return res.status(500).json({ success: false, message: "An unexpected error occurred." });
}

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /developers/widgets
 * Fetch all approved widgets (admin use — for assigning to developers).
 */
router.get("/widgets", requireSiteAdmin, async (req, res) => {
  try {
    const result = await getAllApprovedWidgets();
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return handleServiceError(error, res, "getAllApprovedWidgets");
  }
});

/**
 * PATCH /developers/:userId/widgets/:widgetId/role
 * Change a developer's role on one widget.
 */
router.patch("/:userId/widgets/:widgetId/role", requireSiteAdmin, async (req, res) => {
  const userId = parseInt(req.params.userId, 10);
  const widgetId = parseInt(req.params.widgetId, 10);
  const role = typeof req.body?.role === "string" ? req.body.role : "";
  if (!Number.isInteger(userId) || !Number.isInteger(widgetId) || !isAssignableWidgetRole(role)) {
    return res.status(400).json({
      success: false,
      message: "A valid developer, widget, and role (member or owner) are required.",
    });
  }
  try {
    const updated = await updateDeveloperWidgetRole(userId, widgetId, role);
    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "That developer is not assigned to this widget.",
      });
    }
    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    return handleServiceError(error, res, "updateDeveloperWidgetRole");
  }
});

router.get("/", requireSiteAdmin, async (req, res) => {
  try {
    const result = await getAllDevelopersWithWidgets();
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return handleServiceError(error, res, "getAllDevelopersWithWidgets");
  }
});

export default router;