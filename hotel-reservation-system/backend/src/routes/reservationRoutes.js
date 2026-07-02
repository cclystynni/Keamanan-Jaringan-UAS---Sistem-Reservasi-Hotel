const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const {
  validateReservation,
  handleValidationErrors,
  apiRateLimiter,
  activityLogger,
} = require("../middleware/security");
const {
  getAllReservations,
  getReservationById,
  createReservation,
  updateReservation,
  cancelReservation,
  checkIn,
  checkOut,
} = require("../controllers/reservationController");

router.use(authenticate); // All reservation routes require authentication

router.get("/", apiRateLimiter, getAllReservations);
router.get("/:id", apiRateLimiter, getReservationById);
router.post(
  "/",
  apiRateLimiter,
  validateReservation,
  handleValidationErrors,
  activityLogger("RESERVATION_CREATED", "reservation"),
  createReservation,
);
router.put("/:id", apiRateLimiter, updateReservation);
router.delete("/:id", apiRateLimiter, cancelReservation);

// Check-in/Check-out - Receptionist and Admin only
router.post(
  "/:id/checkin",
  authorize("admin", "receptionist"),
  activityLogger("CHECK_IN", "reservation"),
  checkIn,
);
router.post(
  "/:id/checkout",
  authorize("admin", "receptionist"),
  activityLogger("CHECK_OUT", "reservation"),
  checkOut,
);

module.exports = router;
