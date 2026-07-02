const express = require("express");
const router = express.Router();
const {
  login,
  register,
  logout,
  refreshToken,
  getProfile,
} = require("../controllers/authController");
const { authenticate, invalidateSession } = require("../middleware/auth");
const {
  loginRateLimiter,
  validateLogin,
  validateRegister,
  handleValidationErrors,
} = require("../middleware/security");

// Public routes
router.post(
  "/login",
  loginRateLimiter,
  validateLogin,
  handleValidationErrors,
  login,
);
router.post("/register", validateRegister, handleValidationErrors, register);

// Protected routes
router.post("/logout", authenticate, invalidateSession, logout);
router.post("/refresh", refreshToken);
router.get("/profile", authenticate, getProfile);

module.exports = router;
