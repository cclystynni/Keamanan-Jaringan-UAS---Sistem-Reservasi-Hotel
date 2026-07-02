const logger = require("../config/logger");
const ROLE_HIERARCHY = {
  admin: ["admin", "receptionist", "customer"],
  receptionist: ["receptionist", "customer"],
  customer: ["customer"],
};

// Fortress-compatible permissions
const PERMISSIONS = {
  admin: [
    "room:create",
    "room:read",
    "room:update",
    "room:delete",
    "reservation:create",
    "reservation:read",
    "reservation:update",
    "reservation:delete",
    "user:create",
    "user:read",
    "user:update",
    "user:delete",
    "dashboard:admin",
    "dashboard:receptionist",
    "dashboard:customer",
    "checkin:perform",
    "checkout:perform",
    "report:view",
    "logs:view",
    "settings:manage",
  ],
  receptionist: [
    "room:read",
    "reservation:create",
    "reservation:read",
    "reservation:update",
    "user:read",
    "dashboard:receptionist",
    "dashboard:customer",
    "checkin:perform",
    "checkout:perform",
  ],
  customer: [
    "room:read",
    "reservation:create",
    "reservation:read",
    "reservation:cancel",
    "dashboard:customer",
  ],
};

/**
 * Check if user has permission (Fortress-style permission check)
 * @param {string} userRole - User's role
 * @param {string} permission - Permission to check (e.g., 'room:create')
 * @returns {boolean}
 */
const hasPermission = (userRole, permission) => {
  const roles = ROLE_HIERARCHY[userRole] || [];

  for (const role of roles) {
    const rolePermissions = PERMISSIONS[role] || [];
    if (rolePermissions.includes(permission)) {
      return true;
    }
  }

  return false;
};

/**
 * Check if user can access resource
 * @param {string} userRole - User's role
 * @param {string} resource - Resource name
 * @param {string} action - Action (create, read, update, delete)
 * @returns {boolean}
 */
const canAccess = (userRole, resource, action) => {
  const permission = `${resource}:${action}`;
  return hasPermission(userRole, permission);
};

/**
 * Get all permissions for a role
 * @param {string} role
 * @returns {string[]}
 */
const getRolePermissions = (role) => {
  const roles = ROLE_HIERARCHY[role] || [];
  const permissions = new Set();

  for (const r of roles) {
    (PERMISSIONS[r] || []).forEach((p) => permissions.add(p));
  }

  return Array.from(permissions);
};

/**
 * Assign role to user (Fortress-style)
 * In production, this would call Apache Fortress REST API
 */
const assignRole = async (userId, role) => {
  logger.info("Role assigned", { userId, role, source: "fortress" });
  return { userId, role, assigned: true };
};

/**
 * Deassign role from user
 */
const deassignRole = async (userId, role) => {
  logger.info("Role deassigned", { userId, role, source: "fortress" });
  return { userId, role, deassigned: true };
};

/**
 * Create session (Fortress-style session management)
 */
const createSession = async (userId, roles) => {
  const session = {
    userId,
    roles,
    createdAt: new Date(),
    permissions: roles.flatMap((role) => getRolePermissions(role)),
  };

  logger.info("Fortress session created", { userId, roles });
  return session;
};

/**
 * Check session permissions
 */
const checkSessionPermission = (session, permission) => {
  return session.permissions.includes(permission);
};

module.exports = {
  hasPermission,
  canAccess,
  getRolePermissions,
  assignRole,
  deassignRole,
  createSession,
  checkSessionPermission,
  ROLE_HIERARCHY,
  PERMISSIONS,
};
