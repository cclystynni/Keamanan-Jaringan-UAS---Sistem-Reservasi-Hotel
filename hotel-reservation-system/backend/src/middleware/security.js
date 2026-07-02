const rateLimit = require('express-rate-limit');
const slowDown = require('express-slow-down');
const helmet = require('helmet');
const { body, validationResult } = require('express-validator');
const logger = require('../config/logger');

const globalRateLimiter = rateLimit({
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.ip,
    handler: (req, res) => {
        logger.warn('Rate limit exceeded', {
            ip: req.ip,
            path: req.path,
            userAgent: req.headers['user-agent']
        });
        res.status(429).json({
            success: false,
            message: 'Too many requests. Please try again later.',
            code: 'RATE_LIMIT_EXCEEDED',
            retryAfter: Math.ceil(req.rateLimit.resetTime / 1000)
        });
    }
});

// Layer 7: Login Rate Limiting - Prevent Brute Force attacks
const loginRateLimiter = rateLimit({
    windowMs: parseInt(process.env.LOGIN_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: parseInt(process.env.LOGIN_RATE_LIMIT_MAX_ATTEMPTS) || 5,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true, // Don't count successful logins
    keyGenerator: (req) => req.body.username || req.ip,
    handler: (req, res) => {
        logger.warn('Brute force attack detected - Login rate limit exceeded', {
            ip: req.ip,
            username: req.body.username,
            userAgent: req.headers['user-agent']
        });
        res.status(429).json({
            success: false,
            message: 'Too many login attempts. Account temporarily locked.',
            code: 'BRUTE_FORCE_DETECTED',
            retryAfter: Math.ceil(req.rateLimit.resetTime / 1000)
        });
    }
});

// Layer 7: API-specific rate limiting
const apiRateLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `${req.ip}-${req.user?.id || 'anonymous'}`,
    handler: (req, res) => {
        logger.warn('API rate limit exceeded', {
            ip: req.ip,
            userId: req.user?.id,
            path: req.path
        });
        res.status(429).json({
            success: false,
            message: 'API rate limit exceeded.',
            code: 'API_RATE_LIMIT'
        });
    }
});

// Layer 7: Input Validation Rules
const validateLogin = [
  body("username")
    .trim()
    .isLength({ min: 3, max: 50 })
    .withMessage("Username must be between 3 and 50 characters"),

  body("password").notEmpty().withMessage("Password is required"),
];

const validateRegister = [
    body('username')
        .trim()
        .isLength({ min: 3, max: 50 })
        .withMessage('Username must be between 3 and 50 characters')
        .matches(/^[a-zA-Z0-9_]+$/)
        .withMessage('Username can only contain letters, numbers, and underscores')
        .escape(),
    body('email')
        .isEmail()
        .normalizeEmail()
        .withMessage('Valid email is required'),
    body('password')
        .isLength({ min: 8 })
        .withMessage('Password must be at least 8 characters')
        .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[@$!%*?&])[A-Za-z\\d@$!%*?&]/)
        .withMessage('Password must contain uppercase, lowercase, number, and special character'),
    body('role')
        .optional()
        .isIn(['customer'])
        .withMessage('Invalid role specified')
];

const validateReservation = [
    body('roomId')
        .isInt({ min: 1 })
        .withMessage('Valid room ID is required'),
    body('checkInDate')
        .isISO8601()
        .withMessage('Valid check-in date is required (YYYY-MM-DD)')
        .custom((value) => {
            const checkIn = new Date(value);
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            if (checkIn < today) {
                throw new Error('Check-in date cannot be in the past');
            }
            return true;
        }),
    body('checkOutDate')
        .isISO8601()
        .withMessage('Valid check-out date is required (YYYY-MM-DD)')
        .custom((value, { req }) => {
            const checkIn = new Date(req.body.checkInDate);
            const checkOut = new Date(value);
            if (checkOut <= checkIn) {
                throw new Error('Check-out date must be after check-in date');
            }
            return true;
        }),
    body('guestCount')
        .isInt({ min: 1, max: 10 })
        .withMessage('Guest count must be between 1 and 10')
];

const validateRoom = [
    body('roomNumber')
        .trim()
        .isLength({ min: 1, max: 10 })
        .withMessage('Room number is required')
        .matches(/^[a-zA-Z0-9-]+$/)
        .withMessage('Room number can only contain letters, numbers, and hyphens')
        .escape(),
    body('roomType')
        .isIn(['standard', 'deluxe', 'suite', 'presidential'])
        .withMessage('Invalid room type'),
    body('capacity')
        .isInt({ min: 1, max: 20 })
        .withMessage('Capacity must be between 1 and 20'),
    body('pricePerNight')
        .isFloat({ min: 0 })
        .withMessage('Price must be a positive number'),
    body('floor')
        .isInt({ min: 1, max: 100 })
        .withMessage('Floor must be between 1 and 100')
];

// Validation result handler
const handleValidationErrors = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        logger.warn('Input validation failed', {
            ip: req.ip,
            errors: errors.array(),
            body: { ...req.body, password: undefined } // Don't log password
        });
        return res.status(400).json({
            success: false,
            message: 'Validation failed',
            code: 'VALIDATION_ERROR',
            errors: errors.array().map(err => ({
                field: err.path,
                message: err.msg
            }))
        });
    }
    next();
};

// Layer 6: Security Headers (Presentation Layer data protection)
const securityHeaders = helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "https:"],
            connectSrc: ["'self'"],
            fontSrc: ["'self'", "https://cdn.jsdelivr.net"],
            objectSrc: ["'none'"],
            upgradeInsecureRequests: [],
        },
    },
    hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
});

// Layer 7: Activity Logging Middleware
const activityLogger = (action, resource) => {
    return async (req, res, next) => {
        const originalSend = res.send;
        
        res.send = function(body) {
            originalSend.call(this, body);
            
            // Log after response is sent
            const { logActivity } = require('../services/activityService');
            logActivity({
                userId: req.user?.id,
                action: action,
                resource: resource,
                resourceId: req.params.id || req.body.id,
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'],
                details: {
                    method: req.method,
                    path: req.path,
                    statusCode: res.statusCode,
                    body: { ...req.body, password: undefined }
                },
                severity: res.statusCode >= 400 ? 'warning' : 'info'
            }).catch(err => logger.error('Activity logging error', { error: err.message }));
        };
        
        next();
    };
};

module.exports = {
    globalRateLimiter,
    loginRateLimiter,
    apiRateLimiter,
    validateLogin,
    validateRegister,
    validateReservation,
    validateRoom,
    handleValidationErrors,
    securityHeaders,
    activityLogger
};
