const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const { pool } = require("../config/database");

// Dashboard statistics - Admin and Receptionist
router.get(
  "/stats",
  authenticate,
  authorize("admin", "receptionist"),
  async (req, res) => {
    try {
      const [[roomStats]] = await pool.execute(`
            SELECT 
                COUNT(*) as totalRooms,
                SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as availableRooms,
                SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupiedRooms
            FROM rooms
        `);

      const [[reservationStats]] = await pool.execute(`
            SELECT 
                COUNT(*) as totalReservations,
                SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmedReservations,
                SUM(CASE WHEN status = 'checked_in' THEN 1 ELSE 0 END) as checkedInReservations,
                SUM(CASE WHEN status = 'checked_out' THEN 1 ELSE 0 END) as checkedOutReservations
            FROM reservations
        `);

      const [[revenueStats]] = await pool.execute(`
            SELECT COALESCE(SUM(total_amount), 0) as totalRevenue
            FROM reservations
            WHERE status IN ('confirmed', 'checked_in', 'checked_out')
        `);

      res.json({
        success: true,
        data: { roomStats, reservationStats, revenueStats },
      });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: "Failed to load dashboard data" });
    }
  },
);

// Activity logs - Admin only
router.get("/logs", authenticate, authorize("admin"), async (req, res) => {
  try {
    const {
      getActivityLogs,
      getSuspiciousActivities,
    } = require("../services/activityService");
    const logs = await getActivityLogs(req.query);
    const suspicious = await getSuspiciousActivities();

    res.json({
      success: true,
      data: { logs, suspicious },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: "Failed to load activity logs" });
  }
});

module.exports = router;
