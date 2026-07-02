const express = require("express");
const cors = require("cors");
const morgan = require("morgan");
require("dotenv").config();

const { testConnection } = require("./config/database");
const logger = require("./config/logger");
const { securityHeaders, globalRateLimiter } = require("./middleware/security");

const authRoutes = require("./routes/authRoutes");
const roomRoutes = require("./routes/roomRoutes");
const reservationRoutes = require("./routes/reservationRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");

const app = express();

// Layer 6: Security Headers
app.use(securityHeaders);

// Layer 7: Global Rate Limiting
app.use(globalRateLimiter);

// CORS
app.use(
  cors({
    origin: process.env.NODE_ENV === "production" ? ["http://localhost"] : true,
    credentials: true,
  }),
);

// Body parsing
app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: true, limit: "10kb" }));

// Logging
app.use(
  morgan("combined", { stream: { write: (msg) => logger.info(msg.trim()) } }),
);

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "healthy", timestamp: new Date().toISOString() });
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/rooms", roomRoutes);
app.use("/api/reservations", reservationRoutes);
app.use("/api/dashboard", dashboardRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Endpoint not found",
    code: "NOT_FOUND",
  });
});

// Error handler
app.use((err, req, res, next) => {
  logger.error("Unhandled error", { error: err.message, stack: err.stack });
  res.status(500).json({
    success: false,
    message: "Internal server error",
    code: "INTERNAL_ERROR",
  });
});

const PORT = process.env.PORT || 3000;

// Initialize database connection
testConnection();

app.listen(PORT, "0.0.0.0", () => {
  logger.info(`🚀 Hotel Reservation System running on port ${PORT}`);
  console.log(`🚀 Server running on http://0.0.0.0:${PORT}`);
});

module.exports = app;
