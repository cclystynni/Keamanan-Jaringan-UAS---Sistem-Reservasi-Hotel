const { pool } = require('../config/database');
const logger = require('../config/logger');
const { logActivity } = require('../services/activityService');

/**
 * Room Management Controller
 * Handles CRUD operations for rooms
 */

const getAllRooms = async (req, res) => {
    try {
        const { status, roomType, floor } = req.query;
        let query = 'SELECT * FROM rooms WHERE 1=1';
        const params = [];
        
        if (status) {
            query += ' AND status = ?';
            params.push(status);
        }
        
        if (roomType) {
            query += ' AND room_type = ?';
            params.push(roomType);
        }
        
        if (floor) {
            query += ' AND floor = ?';
            params.push(floor);
        }
        
        query += ' ORDER BY floor, room_number';
        
        const [rooms] = await pool.execute(query, params);
        
        res.json({
            success: true,
            count: rooms.length,
            data: rooms
        });
        
    } catch (error) {
        logger.error('Get rooms error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to retrieve rooms.',
            code: 'ROOMS_ERROR'
        });
    }
};

const getRoomById = async (req, res) => {
    try {
        const { id } = req.params;
        
        const [rooms] = await pool.execute(
            'SELECT * FROM rooms WHERE id = ?',
            [id]
        );
        
        if (rooms.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Room not found.',
                code: 'ROOM_NOT_FOUND'
            });
        }
        
        res.json({
            success: true,
            data: rooms[0]
        });
        
    } catch (error) {
        logger.error('Get room error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to retrieve room.',
            code: 'ROOM_ERROR'
        });
    }
};

const createRoom = async (req, res) => {
    try {
        const { roomNumber, roomType, capacity, pricePerNight, description, amenities, floor } = req.body;
        
        const [result] = await pool.execute(
            `INSERT INTO rooms (room_number, room_type, capacity, price_per_night, description, amenities, floor)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [roomNumber, roomType, capacity, pricePerNight, description, JSON.stringify(amenities), floor]
        );
        
        await logActivity({
            userId: req.user.id,
            action: 'ROOM_CREATED',
            resource: 'room',
            resourceId: result.insertId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: { roomNumber, roomType },
            severity: 'info'
        });
        
        res.status(201).json({
            success: true,
            message: 'Room created successfully.',
            data: { id: result.insertId, roomNumber }
        });
        
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                success: false,
                message: 'Room number already exists.',
                code: 'ROOM_EXISTS'
            });
        }
        
        logger.error('Create room error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to create room.',
            code: 'CREATE_ROOM_ERROR'
        });
    }
};

const updateRoom = async (req, res) => {
    try {
        const { id } = req.params;
        const { roomNumber, roomType, capacity, pricePerNight, description, amenities, status, floor } = req.body;
        
        const [existing] = await pool.execute('SELECT id FROM rooms WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Room not found.',
                code: 'ROOM_NOT_FOUND'
            });
        }
        
        await pool.execute(
            `UPDATE rooms SET room_number = ?, room_type = ?, capacity = ?, price_per_night = ?, 
             description = ?, amenities = ?, status = ?, floor = ? WHERE id = ?`,
            [roomNumber, roomType, capacity, pricePerNight, description, JSON.stringify(amenities), status, floor, id]
        );
        
        await logActivity({
            userId: req.user.id,
            action: 'ROOM_UPDATED',
            resource: 'room',
            resourceId: id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: { roomNumber, status },
            severity: 'info'
        });
        
        res.json({
            success: true,
            message: 'Room updated successfully.'
        });
        
    } catch (error) {
        logger.error('Update room error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to update room.',
            code: 'UPDATE_ROOM_ERROR'
        });
    }
};

const deleteRoom = async (req, res) => {
    try {
        const { id } = req.params;
        
        // Check if room has active reservations
        const [activeReservations] = await pool.execute(
            'SELECT id FROM reservations WHERE room_id = ? AND status IN ("pending", "confirmed", "checked_in")',
            [id]
        );
        
        if (activeReservations.length > 0) {
            return res.status(409).json({
                success: false,
                message: 'Cannot delete room with active reservations.',
                code: 'ROOM_HAS_RESERVATIONS'
            });
        }
        
        await pool.execute('DELETE FROM rooms WHERE id = ?', [id]);
        
        await logActivity({
            userId: req.user.id,
            action: 'ROOM_DELETED',
            resource: 'room',
            resourceId: id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: {},
            severity: 'warning'
        });
        
        res.json({
            success: true,
            message: 'Room deleted successfully.'
        });
        
    } catch (error) {
        logger.error('Delete room error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to delete room.',
            code: 'DELETE_ROOM_ERROR'
        });
    }
};

const getRoomAvailability = async (req, res) => {
    try {
        const { checkInDate, checkOutDate } = req.query;
        
        const [rooms] = await pool.execute(
            `SELECT r.* FROM rooms r
             WHERE r.status = 'available'
             AND r.id NOT IN (
                 SELECT room_id FROM reservations
                 WHERE status IN ('confirmed', 'checked_in')
                 AND ((check_in_date <= ? AND check_out_date > ?)
                   OR (check_in_date < ? AND check_out_date >= ?)
                   OR (check_in_date >= ? AND check_out_date <= ?))
             )
             ORDER BY r.floor, r.room_number`,
            [checkOutDate, checkInDate, checkOutDate, checkInDate, checkInDate, checkOutDate]
        );
        
        res.json({
            success: true,
            count: rooms.length,
            data: rooms
        });
        
    } catch (error) {
        logger.error('Get room availability error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to check room availability.',
            code: 'AVAILABILITY_ERROR'
        });
    }
};

module.exports = { getAllRooms, getRoomById, createRoom, updateRoom, deleteRoom, getRoomAvailability };