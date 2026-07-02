const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const {
  validateRoom,
  handleValidationErrors,
  apiRateLimiter,
  activityLogger,
} = require("../middleware/security");
const {
  getAllRooms,
  getRoomById,
  createRoom,
  updateRoom,
  deleteRoom,
  getRoomAvailability,
} = require("../controllers/roomController");

// Public routes (with rate limiting)
router.get("/", apiRateLimiter, getAllRooms);
router.get("/availability", apiRateLimiter, getRoomAvailability);
router.get("/:id", apiRateLimiter, getRoomById);

// Protected routes - Admin only
router.post(
  "/",
  authenticate,
  authorize("admin"),
  validateRoom,
  handleValidationErrors,
  activityLogger("ROOM_CREATED", "room"),
  createRoom,
);
router.put(
  "/:id",
  authenticate,
  authorize("admin"),
  validateRoom,
  handleValidationErrors,
  activityLogger("ROOM_UPDATED", "room"),
  updateRoom,
);
router.delete(
  "/:id",
  authenticate,
  authorize("admin"),
  activityLogger("ROOM_DELETED", "room"),
  deleteRoom,
);

module.exports = router;
