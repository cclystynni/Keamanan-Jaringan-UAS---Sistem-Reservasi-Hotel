const { pool } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');
const { logActivity } = require('../services/activityService');

/**
 * Reservation Controller
 * Handles reservation CRUD with Layer 7 Double Booking Prevention
 */

const generateBookingReference = () => {
    return 'BK' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 5).toUpperCase();
};

const getAllReservations = async (req, res) => {
    try {
        let query = `
            SELECT r.*, u.username, u.email, rm.room_number, rm.room_type
            FROM reservations r
            JOIN users u ON r.user_id = u.id
            JOIN rooms rm ON r.room_id = rm.id
        `;
        const params = [];
        
        // Customers can only see their own reservations
        if (req.user.role === 'customer') {
            query += ' WHERE r.user_id = ?';
            params.push(req.user.id);
        }
        
        query += ' ORDER BY r.created_at DESC';
        
        const [reservations] = await pool.execute(query, params);
        
        res.json({
            success: true,
            count: reservations.length,
            data: reservations
        });
        
    } catch (error) {
        logger.error('Get reservations error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to retrieve reservations.',
            code: 'RESERVATIONS_ERROR'
        });
    }
};

const getReservationById = async (req, res) => {
    try {
        const { id } = req.params;
        
        let query = `
            SELECT r.*, u.username, u.email, rm.room_number, rm.room_type, rm.price_per_night
            FROM reservations r
            JOIN users u ON r.user_id = u.id
            JOIN rooms rm ON r.room_id = rm.id
            WHERE r.id = ?
        `;
        const params = [id];
        
        if (req.user.role === 'customer') {
            query += ' AND r.user_id = ?';
            params.push(req.user.id);
        }
        
        const [reservations] = await pool.execute(query, params);
        
        if (reservations.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Reservation not found.',
                code: 'RESERVATION_NOT_FOUND'
            });
        }
        
        res.json({
            success: true,
            data: reservations[0]
        });
        
    } catch (error) {
        logger.error('Get reservation error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to retrieve reservation.',
            code: 'RESERVATION_ERROR'
        });
    }
};

/**
 * Layer 7: Double Booking Prevention
 * Uses optimistic locking with reservation_locks table
 */
const createReservation = async (req, res) => {
    let connection;
    try {
        const { roomId, checkInDate, checkOutDate, guestCount, specialRequests } = req.body;
        const userId = req.user.id;
        const ipAddress = req.ip;
        const userAgent = req.headers['user-agent'];
        
        connection = await pool.getConnection();
        await connection.beginTransaction();
        
        try {
            // Step 1: Check if room exists and is available
            const [rooms] = await connection.execute(
                'SELECT * FROM rooms WHERE id = ? AND status = "available"',
                [roomId]
            );
            
            if (rooms.length === 0) {
                await connection.rollback();
                return res.status(404).json({
                    success: false,
                    message: 'Room not found or not available.',
                    code: 'ROOM_NOT_AVAILABLE'
                });
            }
            
            const room = rooms[0];
            
            // Step 2: Layer 7 - Check for existing reservations (Double Booking Prevention)
            const [existingReservations] = await connection.execute(
                `SELECT id FROM reservations 
                 WHERE room_id = ? 
                 AND status IN ('confirmed', 'checked_in')
                 AND ((check_in_date <= ? AND check_out_date > ?)
                   OR (check_in_date < ? AND check_out_date >= ?)
                   OR (check_in_date >= ? AND check_out_date <= ?))`,
                [roomId, checkOutDate, checkInDate, checkOutDate, checkInDate, checkInDate, checkOutDate]
            );
            
            if (existingReservations.length > 0) {
                await connection.rollback();
                
                await logActivity({
                    userId,
                    action: 'DOUBLE_BOOKING_ATTEMPT',
                    resource: 'reservation',
                    ipAddress,
                    userAgent,
                    details: { roomId, checkInDate, checkOutDate },
                    severity: 'warning'
                });
                
                return res.status(409).json({
                    success: false,
                    message: 'Room is already booked for the selected dates. Please choose different dates.',
                    code: 'DOUBLE_BOOKING_PREVENTED'
                });
            }
            
            // Step 3: Layer 7 - Acquire optimistic lock
            const lockToken = uuidv4();
            const lockExpiry = new Date(Date.now() + 5 * 60000); // 5 minutes
            
            try {
                await connection.execute(
                    'INSERT INTO reservation_locks (room_id, lock_date, lock_token, expires_at) VALUES (?, ?, ?, ?)',
                    [roomId, checkInDate, lockToken, lockExpiry]
                );
            } catch (lockError) {
                if (lockError.code === 'ER_DUP_ENTRY') {
                    await connection.rollback();
                    
                    await logActivity({
                        userId,
                        action: 'DOUBLE_BOOKING_ATTEMPT',
                        resource: 'reservation',
                        ipAddress,
                        userAgent,
                        details: { roomId, checkInDate, reason: 'Optimistic lock conflict' },
                        severity: 'warning'
                    });
                    
                    return res.status(409).json({
                        success: false,
                        message: 'Room is currently being booked by another user. Please try again.',
                        code: 'BOOKING_IN_PROGRESS'
                    });
                }
                throw lockError;
            }
            
            // Step 4: Calculate total amount
            const checkIn = new Date(checkInDate);
            const checkOut = new Date(checkOutDate);
            const nights = Math.ceil((checkOut - checkIn) / (1000 * 60 * 60 * 24));
            const totalAmount = nights * room.price_per_night;
            
            // Step 5: Create reservation
            const bookingReference = generateBookingReference();
            
            const [result] = await connection.execute(
                `INSERT INTO reservations (user_id, room_id, booking_reference, check_in_date, check_out_date, 
                 guest_count, total_amount, status, special_requests)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)`,
                [userId, roomId, bookingReference, checkInDate, checkOutDate, guestCount, totalAmount, specialRequests]
            );
            
            // Step 6: Update room status
            await connection.execute(
                'UPDATE rooms SET status = "occupied" WHERE id = ?',
                [roomId]
            );
            
            // Step 7: Release lock
            await connection.execute(
                'DELETE FROM reservation_locks WHERE lock_token = ?',
                [lockToken]
            );
            
            await connection.commit();
            
            await logActivity({
                userId,
                action: 'RESERVATION_CREATED',
                resource: 'reservation',
                resourceId: result.insertId,
                ipAddress,
                userAgent,
                details: { bookingReference, roomId, checkInDate, checkOutDate, totalAmount },
                severity: 'info'
            });
            
            res.status(201).json({
                success: true,
                message: 'Reservation created successfully.',
                data: {
                    reservationId: result.insertId,
                    bookingReference,
                    roomId,
                    checkInDate,
                    checkOutDate,
                    nights,
                    totalAmount,
                    status: 'confirmed'
                }
            });
            
        } catch (innerError) {
            await connection.rollback();
            throw innerError;
        }
        
    } catch (error) {
        logger.error('Create reservation error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to create reservation.',
            code: 'CREATE_RESERVATION_ERROR'
        });
    } finally {
        if (connection) connection.release();
    }
};

const updateReservation = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, specialRequests } = req.body;
        
        const [existing] = await pool.execute(
            'SELECT * FROM reservations WHERE id = ?',
            [id]
        );
        
        if (existing.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Reservation not found.',
                code: 'RESERVATION_NOT_FOUND'
            });
        }
        
        const reservation = existing[0];
        
        // Customers can only update their own reservations
        if (req.user.role === 'customer' && reservation.user_id !== req.user.id) {
            await logActivity({
                userId: req.user.id,
                action: 'ACCESS_DENIED',
                resource: 'reservation',
                resourceId: id,
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'],
                details: { reason: 'Customer tried to update another user reservation' },
                severity: 'warning'
            });
            
            return res.status(403).json({
                success: false,
                message: 'Access denied. You can only update your own reservations.',
                code: 'FORBIDDEN'
            });
        }
        
        await pool.execute(
            'UPDATE reservations SET status = ?, special_requests = ? WHERE id = ?',
            [status, specialRequests, id]
        );
        
        await logActivity({
            userId: req.user.id,
            action: 'RESERVATION_UPDATED',
            resource: 'reservation',
            resourceId: id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: { status, specialRequests },
            severity: 'info'
        });
        
        res.json({
            success: true,
            message: 'Reservation updated successfully.'
        });
        
    } catch (error) {
        logger.error('Update reservation error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to update reservation.',
            code: 'UPDATE_RESERVATION_ERROR'
        });
    }
};

const cancelReservation = async (req, res) => {
    try {
        const { id } = req.params;
        
        const [existing] = await pool.execute(
            'SELECT * FROM reservations WHERE id = ?',
            [id]
        );
        
        if (existing.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Reservation not found.',
                code: 'RESERVATION_NOT_FOUND'
            });
        }
        
        const reservation = existing[0];
        
        if (req.user.role === 'customer' && reservation.user_id !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'Access denied.',
                code: 'FORBIDDEN'
            });
        }
        
        if (reservation.status === 'checked_in') {
            return res.status(409).json({
                success: false,
                message: 'Cannot cancel a checked-in reservation.',
                code: 'CHECKED_IN_RESERVATION'
            });
        }
        
        await pool.execute(
            'UPDATE reservations SET status = "cancelled" WHERE id = ?',
            [id]
        );
        
        // Free up the room
        await pool.execute(
            'UPDATE rooms SET status = "available" WHERE id = ?',
            [reservation.room_id]
        );
        
        await logActivity({
            userId: req.user.id,
            action: 'RESERVATION_CANCELLED',
            resource: 'reservation',
            resourceId: id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: { bookingReference: reservation.booking_reference },
            severity: 'info'
        });
        
        res.json({
            success: true,
            message: 'Reservation cancelled successfully.'
        });
        
    } catch (error) {
        logger.error('Cancel reservation error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to cancel reservation.',
            code: 'CANCEL_RESERVATION_ERROR'
        });
    }
};

/**
 * Check In - Layer 7: Status transition validation
 */
const checkIn = async (req, res) => {
    try {
        const { id } = req.params;
        
        const [existing] = await pool.execute(
            'SELECT * FROM reservations WHERE id = ?',
            [id]
        );
        
        if (existing.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Reservation not found.',
                code: 'RESERVATION_NOT_FOUND'
            });
        }
        
        const reservation = existing[0];
        
        if (reservation.status !== 'confirmed') {
            return res.status(409).json({
                success: false,
                message: `Cannot check in. Reservation status is ${reservation.status}.`,
                code: 'INVALID_STATUS'
            });
        }
        
        const today = new Date().toISOString().split('T')[0];
        if (reservation.check_in_date > today) {
            return res.status(409).json({
                success: false,
                message: 'Check-in date has not arrived yet.',
                code: 'EARLY_CHECKIN'
            });
        }
        
        await pool.execute(
            'UPDATE reservations SET status = "checked_in" WHERE id = ?',
            [id]
        );
        
        await logActivity({
            userId: req.user.id,
            action: 'CHECK_IN',
            resource: 'reservation',
            resourceId: id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: { bookingReference: reservation.booking_reference },
            severity: 'info'
        });
        
        res.json({
            success: true,
            message: 'Check-in successful.',
            data: { bookingReference: reservation.booking_reference }
        });
        
    } catch (error) {
        logger.error('Check-in error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Check-in failed.',
            code: 'CHECKIN_ERROR'
        });
    }
};

/**
 * Check Out
 */
const checkOut = async (req, res) => {
    try {
        const { id } = req.params;
        
        const [existing] = await pool.execute(
            'SELECT * FROM reservations WHERE id = ?',
            [id]
        );
        
        if (existing.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Reservation not found.',
                code: 'RESERVATION_NOT_FOUND'
            });
        }
        
        const reservation = existing[0];
        
        if (reservation.status !== 'checked_in') {
            return res.status(409).json({
                success: false,
                message: `Cannot check out. Reservation status is ${reservation.status}.`,
                code: 'INVALID_STATUS'
            });
        }
        
        await pool.execute(
            'UPDATE reservations SET status = "checked_out" WHERE id = ?',
            [id]
        );
        
        // Free up the room
        await pool.execute(
            'UPDATE rooms SET status = "cleaning" WHERE id = ?',
            [reservation.room_id]
        );
        
        await logActivity({
            userId: req.user.id,
            action: 'CHECK_OUT',
            resource: 'reservation',
            resourceId: id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: { bookingReference: reservation.booking_reference },
            severity: 'info'
        });
        
        res.json({
            success: true,
            message: 'Check-out successful.',
            data: { bookingReference: reservation.booking_reference }
        });
        
    } catch (error) {
        logger.error('Check-out error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Check-out failed.',
            code: 'CHECKOUT_ERROR'
        });
    }
};

module.exports = {
    getAllReservations,
    getReservationById,
    createReservation,
    updateReservation,
    cancelReservation,
    checkIn,
    checkOut
};
