const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../config/database');
const logger = require('../config/logger');
const { logActivity } = require('../services/activityService');
const { createSession } = require('../services/fortressService');

const generateTokens = (user) => {
    const accessToken = jwt.sign(
        { 
            userId: user.id, 
            username: user.username, 
            role: user.role 
        },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || '15m' }
    );
    
    const refreshToken = jwt.sign(
        { userId: user.id, type: 'refresh' },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d' }
    );
    
    return { accessToken, refreshToken };
};

const login = async (req, res) => {
    try {
        const { username, password } = req.body;
        const ipAddress = req.ip;
        const userAgent = req.headers['user-agent'];
        
        // Find user
        const [users] = await pool.execute(
            'SELECT * FROM users WHERE username = ? OR email = ?',
            [username, username]
        );
        
        if (users.length === 0) {
            await logActivity({
                userId: null,
                action: 'LOGIN_FAILED',
                resource: 'auth',
                ipAddress,
                userAgent,
                details: { username, reason: 'User not found' },
                severity: 'warning'
            });
            
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials.',
                code: 'INVALID_CREDENTIALS'
            });
        }
        
        const user = users[0];
        
        // Check if account is locked
        if (user.locked_until && new Date(user.locked_until) > new Date()) {
            const remainingMinutes = Math.ceil((new Date(user.locked_until) - new Date()) / 60000);
            
            await logActivity({
                userId: user.id,
                action: 'LOGIN_BLOCKED',
                resource: 'auth',
                ipAddress,
                userAgent,
                details: { username, reason: 'Account locked', remainingMinutes },
                severity: 'warning'
            });
            
            return res.status(423).json({
                success: false,
                message: `Account locked. Try again in ${remainingMinutes} minutes.`,
                code: 'ACCOUNT_LOCKED',
                lockedUntil: user.locked_until
            });
        }
        
        // Verify password (Layer 6: Password Hashing)
        const isValidPassword = await bcrypt.compare(
    password,
    user.password_hash
);

console.log("PASSWORD INPUT:", password);
console.log("HASH DB:", user.password_hash);
console.log("COMPARE RESULT:", isValidPassword);

if (!isValidPassword) {
    // Increment failed attempts
    const failedAttempts = user.failed_login_attempts + 1;
    const maxAttempts = parseInt(process.env.MAX_LOGIN_ATTEMPTS) || 5;

    if (failedAttempts >= maxAttempts) {
        const lockoutDuration = parseInt(process.env.LOCKOUT_DURATION_MINUTES) || 30;
        const lockedUntil = new Date(Date.now() + lockoutDuration * 60000);

        await pool.execute(
            'UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?',
            [failedAttempts, lockedUntil, user.id]
        );

                
                await logActivity({
                    userId: user.id,
                    action: 'ACCOUNT_LOCKED',
                    resource: 'auth',
                    ipAddress,
                    userAgent,
                    details: { username, failedAttempts, lockedUntil },
                    severity: 'critical'
                });
                
                return res.status(423).json({
                    success: false,
                    message: `Too many failed attempts. Account locked for ${lockoutDuration} minutes.`,
                    code: 'ACCOUNT_LOCKED'
                });
            }
            
            await pool.execute(
                'UPDATE users SET failed_login_attempts = ? WHERE id = ?',
                [failedAttempts, user.id]
            );
            
            await logActivity({
                userId: user.id,
                action: 'LOGIN_FAILED',
                resource: 'auth',
                ipAddress,
                userAgent,
                details: { username, reason: 'Invalid password', failedAttempts },
                severity: 'warning'
            });
            
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials.',
                code: 'INVALID_CREDENTIALS',
                remainingAttempts: maxAttempts - failedAttempts
            });
        }
        
        // Reset failed attempts on successful login
        await pool.execute(
            'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login = NOW() WHERE id = ?',
            [user.id]
        );
        
        // Generate tokens
        const { accessToken, refreshToken } = generateTokens(user);
        
        // Create session in database (Layer 5: Session Management)
        const sessionToken = uuidv4();
        const expiresAt = new Date(Date.now() + (parseInt(process.env.SESSION_EXPIRES_IN) || 3600000));
        
        await pool.execute(
            'INSERT INTO sessions (user_id, session_token, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)',
            [user.id, accessToken, ipAddress, userAgent, expiresAt]
        );
        
        // Create Fortress session (Layer 5: RBAC)
        const fortressSession = await createSession(user.id, [user.role]);
        
        await logActivity({
            userId: user.id,
            action: 'LOGIN_SUCCESS',
            resource: 'auth',
            ipAddress,
            userAgent,
            details: { username, role: user.role },
            severity: 'info'
        });
        
        res.json({
            success: true,
            message: 'Login successful',
            data: {
                user: {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    role: user.role
                },
                tokens: {
                    accessToken,
                    refreshToken
                },
                fortressSession: {
                    roles: fortressSession.roles,
                    permissions: fortressSession.permissions
                }
            }
        });
        
    } catch (error) {
        logger.error('Login error', { error: error.message, username: req.body.username });
        res.status(500).json({
            success: false,
            message: 'Login failed. Please try again.',
            code: 'LOGIN_ERROR'
        });
    }
};

const register = async (req, res) => {
    try {
        const { username, email, password } = req.body;
        const ipAddress = req.ip;
        const userAgent = req.headers['user-agent'];
        
        // Check if user exists
        const [existingUsers] = await pool.execute(
            'SELECT id FROM users WHERE username = ? OR email = ?',
            [username, email]
        );
        
        if (existingUsers.length > 0) {
            await logActivity({
                userId: null,
                action: 'REGISTER_FAILED',
                resource: 'auth',
                ipAddress,
                userAgent,
                details: { username, email, reason: 'User already exists' },
                severity: 'warning'
            });
            
            return res.status(409).json({
                success: false,
                message: 'Username or email already exists.',
                code: 'USER_EXISTS'
            });
        }
        
        // Hash password (Layer 6: Password Hashing with bcrypt)
        const saltRounds = parseInt(process.env.BCRYPT_ROUNDS) || 12;
        const passwordHash = await bcrypt.hash(password, saltRounds);
        
        // Create user with default 'customer' role
        const [result] = await pool.execute(
            'INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)',
            [username, email, passwordHash, 'customer']
        );
        
        await logActivity({
            userId: result.insertId,
            action: 'REGISTER_SUCCESS',
            resource: 'auth',
            ipAddress,
            userAgent,
            details: { username, email, role: 'customer' },
            severity: 'info'
        });
        
        res.status(201).json({
            success: true,
            message: 'Registration successful. Please login.',
            data: {
                userId: result.insertId,
                username,
                email
            }
        });
        
    } catch (error) {
        logger.error('Registration error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Registration failed. Please try again.',
            code: 'REGISTER_ERROR'
        });
    }
};

const logout = async (req, res) => {
    try {
        const token = req.sessionToken;
        
        if (token) {
            await pool.execute(
                'DELETE FROM sessions WHERE session_token = ?',
                [token]
            );
        }
        
        await logActivity({
            userId: req.user?.id,
            action: 'LOGOUT',
            resource: 'auth',
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            details: { username: req.user?.username },
            severity: 'info'
        });
        
        res.json({
            success: true,
            message: 'Logout successful'
        });
        
    } catch (error) {
        logger.error('Logout error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Logout failed.',
            code: 'LOGOUT_ERROR'
        });
    }
};

const refreshToken = async (req, res) => {
    try {
        const { refreshToken } = req.body;
        
        if (!refreshToken) {
            return res.status(401).json({
                success: false,
                message: 'Refresh token required.',
                code: 'NO_REFRESH_TOKEN'
            });
        }
        
        const decoded = jwt.verify(refreshToken, process.env.JWT_SECRET);
        
        if (decoded.type !== 'refresh') {
            return res.status(401).json({
                success: false,
                message: 'Invalid refresh token.',
                code: 'INVALID_REFRESH_TOKEN'
            });
        }
        
        const [users] = await pool.execute(
            'SELECT id, username, email, role FROM users WHERE id = ? AND is_active = TRUE',
            [decoded.userId]
        );
        
        if (users.length === 0) {
            return res.status(401).json({
                success: false,
                message: 'User not found or inactive.',
                code: 'USER_NOT_FOUND'
            });
        }
        
        const tokens = generateTokens(users[0]);
        
        res.json({
            success: true,
            data: tokens
        });
        
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({
                success: false,
                message: 'Refresh token expired. Please login again.',
                code: 'REFRESH_TOKEN_EXPIRED'
            });
        }
        
        logger.error('Token refresh error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Token refresh failed.',
            code: 'REFRESH_ERROR'
        });
    }
};

const getProfile = async (req, res) => {
    try {
        const [users] = await pool.execute(
            'SELECT id, username, email, role, created_at, last_login FROM users WHERE id = ?',
            [req.user.id]
        );
        
        if (users.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'User not found.',
                code: 'USER_NOT_FOUND'
            });
        }
        
        res.json({
            success: true,
            data: users[0]
        });
        
    } catch (error) {
        logger.error('Get profile error', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Failed to retrieve profile.',
            code: 'PROFILE_ERROR'
        });
    }
};

module.exports = { login, register, logout, refreshToken, getProfile };

