import type { Request, Response, NextFunction } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { database } from '../config/database.js';

// Authenticated user information
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

// Extend Express Request
declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

// BetterAuth JWKS endpoint
const authURL = process.env.BETTER_AUTH_URL || 'http://localhost:5000';

const JWKS = createRemoteJWKSet(new URL(`${authURL}/api/auth/jwks`));

// Verify JWT and load current user
export async function verifyToken(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const authorization = req.headers.authorization;

    if (!authorization?.startsWith('Bearer ')) {
      res.status(401).json({
        success: false,
        message: 'Authentication token is required',
      });
      return;
    }

    const token = authorization.split(' ')[1];

    if (!token) {
      res.status(401).json({
        success: false,
        message: 'Invalid authentication token',
      });
      return;
    }

    // Verify token using BetterAuth public keys
    const { payload } = await jwtVerify(token, JWKS);

    if (typeof payload.email !== 'string') {
      res.status(401).json({
        success: false,
        message: 'Invalid token payload',
      });
      return;
    }

    // Always get the latest user information from MongoDB
    const user = await database.collection('user').findOne({
      email: payload.email,
    });

    if (!user) {
      res.status(401).json({
        success: false,
        message: 'User not found',
      });
      return;
    }

    // Block deactivated managers, including existing sessions
    if (user.role === 'manager' && user.isActive === false) {
      res.status(403).json({
        success: false,
        message: 'Your manager account has been deactivated',
      });
      return;
    }

    req.authUser = {
      id: String(user._id ?? user.id),
      name: String(user.name ?? ''),
      email: String(user.email),
      role: String(user.role ?? 'customer'),
    };

    next();
  } catch (error) {
    console.error('JWT verification failed:', error);

    res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication token',
    });
  }
}

// Role-based authorization
export function authorizeRoles(...allowedRoles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
      return;
    }

    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        success: false,
        message: 'You do not have permission to access this resource',
      });
      return;
    }

    next();
  };
}
