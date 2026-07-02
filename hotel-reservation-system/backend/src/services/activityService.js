const { pool } = require('../config/database');
const logger = require('../config/logger');

const logActivity = async ({ userId, action, resource, resourceId, ipAddress, userAgent, details, severity = 'info' }) => {
    try {
        const [result] = await pool.execute(
            `INSERT INTO activity_logs (user_id, action, resource, resource_id, ip_address, user_agent, details, severity)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [userId || null, action, resource, resourceId || null, ipAddress, userAgent, JSON.stringify(details), severity]
        );
        
        // Also log to Winston for real-time monitoring
        const logData = {
            userId,
            action,
            resource,
            resourceId,
            ipAddress,
            severity
        };
        
        if (severity === 'critical') {
            logger.error('CRITICAL SECURITY EVENT', logData);
        } else if (severity === 'warning') {
            logger.warn('Security warning', logData);
        } else {
            logger.info('Activity logged', logData);
        }
        
        return result.insertId;
    } catch (error) {
        logger.error('Failed to log activity', { error: error.message, action, resource });
        throw error;
    }
};

const getActivityLogs = async (filters = {}) => {
    try {
        let query = 'SELECT * FROM activity_logs WHERE 1=1';
        const params = [];
        
        if (filters.userId) {
            query += ' AND user_id = ?';
            params.push(filters.userId);
        }
        
        if (filters.action) {
            query += ' AND action = ?';
            params.push(filters.action);
        }
        
        if (filters.severity) {
            query += ' AND severity = ?';
            params.push(filters.severity);
        }
        
        if (filters.startDate) {
            query += ' AND created_at >= ?';
            params.push(filters.startDate);
        }
        
        if (filters.endDate) {
            query += ' AND created_at <= ?';
            params.push(filters.endDate);
        }
        
        query += ' ORDER BY created_at DESC LIMIT 1000';
        
        const [logs] = await pool.execute(query, params);
        return logs;
    } catch (error) {
        logger.error('Failed to retrieve activity logs', { error: error.message });
        throw error;
    }
};

const getSuspiciousActivities = async () => {
    try {
        // Detect suspicious patterns
        const [failedLogins] = await pool.execute(
            `SELECT ip_address, COUNT(*) as attempt_count 
             FROM activity_logs 
             WHERE action = 'LOGIN_FAILED' AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)
             GROUP BY ip_address 
             HAVING attempt_count >= 5`
        );
        
        const [unauthorizedAccess] = await pool.execute(
            `SELECT user_id, ip_address, COUNT(*) as attempt_count 
             FROM activity_logs 
             WHERE action = 'ACCESS_DENIED' AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)
             GROUP BY user_id, ip_address 
             HAVING attempt_count >= 3`
        );
        
        return {
            failedLogins,
            unauthorizedAccess,
            totalSuspicious: failedLogins.length + unauthorizedAccess.length
        };
    } catch (error) {
        logger.error('Failed to detect suspicious activities', { error: error.message });
        throw error;
    }
};

module.exports = { logActivity, getActivityLogs, getSuspiciousActivities };
