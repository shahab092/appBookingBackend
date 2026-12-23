const express = require("express");
const router = express.Router();

const {
  register,
  verifyOtp,
  login,
  refreshAccessToken,
  logoutUser,
  forgotPassword,
  resetPassword,
} = require("../controllers/authController");

// const { verifyJWT } = require("../middlewares/auth.middleware");

// Routes
router.post("/register", register);
router.post('/verify-otp', verifyOtp);
router.post("/login", login);
router.post("/refresh-token", refreshAccessToken);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);
// router.post("/logout", verifyJWT, logoutUser);

module.exports = router;
