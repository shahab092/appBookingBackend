const express = require("express");
const router = express.Router();
const authenticate = require("../middleware/auth");
const isAdmin = require("../middleware/isAdmin");
const {
  previewPayout,
  releasePayout,
  markPayoutPaid,
  markPayoutFailed,
  listPayouts,
  getPayout,
  getMyPayouts,
} = require("../controllers/payoutController");

// Doctor — own payouts (must stay above "/:id")
router.get("/me", authenticate, getMyPayouts);

// Admin
router.get("/preview", authenticate, isAdmin, previewPayout);
router.get("/", authenticate, isAdmin, listPayouts);
router.post("/", authenticate, isAdmin, releasePayout);
router.get("/:id", authenticate, isAdmin, getPayout);
router.patch("/:id/mark-paid", authenticate, isAdmin, markPayoutPaid);
router.patch("/:id/mark-failed", authenticate, isAdmin, markPayoutFailed);

module.exports = router;
