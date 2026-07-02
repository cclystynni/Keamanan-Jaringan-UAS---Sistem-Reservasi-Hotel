const jwt = require("jsonwebtoken");
const { pool } = require("../config/database");
const logger = require("../config/logger");

/**
 * Layer 5 (Session Layer) Security Implementation
 * - Authentication verification
 * - Session management
 * - Token validation
 */

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      logger.warn("Unauthorized access attempt - No token provided", {
        ip: req.ip,
        path: req.path,
        userAgent: req.headers["user-agent"],
      });

      return res.status(401).json({
        success: false,
        message: "Access denied. No token provided.",
        code: "UNAUTHORIZED",
      });
    }

    const token = authHeader.substring(7);

    // Verify JWT token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Check if session is still valid
    const [sessions] = await pool.execute(
      "SELECT * FROM sessions WHERE session_token = ? AND expires_at > NOW() AND user_id = ?",
      [token, decoded.userId],
    );

    if (sessions.length === 0) {
      logger.warn("Invalid or expired session", {
        userId: decoded.userId,
        ip: req.ip,
      });

      return res.status(401).json({
        success: false,
        message: "Session expired or invalid.",
        code: "SESSION_EXPIRED",
      });
    }

    const [users] = await pool.execute(
      "SELECT id, username, email, role, is_active FROM users WHERE id = ?",
      [decoded.userId],
    );

    if (users.length === 0 || !users[0].is_active) {
      return res.status(401).json({
        success: false,
        message: "User account is inactive.",
        code: "ACCOUNT_INACTIVE",
      });
    }

    req.user = users[0];
    req.sessionToken = token;

    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        success: false,
        message: "Token expired.",
        code: "TOKEN_EXPIRED",
      });
    }

    if (error.name === "JsonWebTokenError") {
      return res.status(401).json({
        success: false,
        message: "Invalid token.",
        code: "INVALID_TOKEN",
      });
    }

    logger.error("Authentication error", {
      error: error.message,
    });

    return res.status(500).json({
      success: false,
      message: "Authentication error.",
      code: "AUTH_ERROR",
    });
  }
};

/**
 * RBAC Authorization
 */
const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      logger.warn("Access control violation", {
        userId: req.user.id,
        role: req.user.role,
        path: req.path,
      });

      return res.status(403).json({
        success: false,
        message: "Access denied.",
        code: "FORBIDDEN",
      });
    }

    next();
  };
};

/**
 * Logout Session
 */
const invalidateSession = async (req, res, next) => {
  try {
    const token = req.sessionToken;

    if (token) {
      await pool.execute("DELETE FROM sessions WHERE session_token = ?", [
        token,
      ]);
    }

    next();
  } catch (error) {
    logger.error("Session invalidation error", {
      error: error.message,
    });

    next();
  }
};

module.exports = {
  authenticate,
  authorize,
  invalidateSession,
};
