import { Router, Request, Response } from 'express';
import { Db, ObjectId } from 'mongodb';

import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const router = Router();

let adminDatabase: Db;

export function setAdminDatabase(db: Db) {
  adminDatabase = db;
}

// Only Admin can access these routes
const adminAccess = [verifyToken, authorizeRoles('admin')];

// GET: All users with search, role filter and pagination
router.get('/users', adminAccess, async (req: Request, res: Response) => {
  try {
    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const role = typeof req.query.role === 'string' ? req.query.role : '';

    const page = Math.max(1, Number(req.query.page) || 1);

    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));

    const filter: Record<string, unknown> = {};

    if (search) {
      const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      filter.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
      ];
    }

    if (role) {
      if (!['customer', 'manager', 'admin'].includes(role)) {
        res.status(400).json({
          success: false,
          message: 'Invalid role filter',
        });
        return;
      }

      filter.role = role;
    }

    const usersCollection = adminDatabase.collection('user');

    const totalUsers = await usersCollection.countDocuments(filter);

    const users = await usersCollection
      .find(filter, {
        projection: {
          id: 1,
          name: 1,
          email: 1,
          image: 1,
          role: 1,
          isActive: 1,
          createdAt: 1,
          updatedAt: 1,
        },
      })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();

    res.status(200).json({
      success: true,
      message: 'Users fetched successfully',
      data: users,
      pagination: {
        totalUsers,
        currentPage: page,
        totalPages: Math.ceil(totalUsers / limit),
        limit,
      },
    });
  } catch (error) {
    console.error('Admin users fetch error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch users',
    });
  }
});

// GET: Single user details
router.get('/users/:id', adminAccess, async (req: Request, res: Response) => {
  try {
    const idParam = req.params.id;
    const userId = typeof idParam === 'string' ? idParam : idParam?.[0];

    if (!userId) {
      res.status(400).json({
        success: false,
        message: 'User ID is required',
      });
      return;
    }

    const usersCollection = adminDatabase.collection('user');

    let user = null;

    if (ObjectId.isValid(userId)) {
      user = await usersCollection.findOne(
        { _id: ObjectId.createFromHexString(userId) },
        {
          projection: {
            name: 1,
            email: 1,
            image: 1,
            role: 1,
            isActive: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      );
    }

    if (!user) {
      user = await usersCollection.findOne(
        { id: userId },
        {
          projection: {
            name: 1,
            email: 1,
            image: 1,
            role: 1,
            isActive: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      );
    }

    if (!user) {
      res.status(404).json({
        success: false,
        message: 'User not found',
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: 'User details fetched successfully',
      data: user,
    });
  } catch (error) {
    console.error('Admin user details error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch user details',
    });
  }
});

// PATCH: Change a user's role
router.patch(
  '/users/:id/role',
  adminAccess,
  async (req: Request, res: Response) => {
    try {
      const idParam = req.params.id;
      const userId = typeof idParam === 'string' ? idParam : idParam?.[0];

      const { role } = req.body;

      if (!userId) {
        res.status(400).json({
          success: false,
          message: 'User ID is required',
        });
        return;
      }

      if (!['customer', 'manager', 'admin'].includes(role)) {
        res.status(400).json({
          success: false,
          message: 'Role must be customer, manager or admin',
        });
        return;
      }

      // Prevent an Admin from changing their own role
      if (userId === req.authUser?.id) {
        res.status(400).json({
          success: false,
          message: 'You cannot change your own role',
        });
        return;
      }

      const usersCollection = adminDatabase.collection('user');

      let targetUser = null;

      if (ObjectId.isValid(userId)) {
        targetUser = await usersCollection.findOne({
          _id: ObjectId.createFromHexString(userId),
        });
      }

      if (!targetUser) {
        targetUser = await usersCollection.findOne({
          id: userId,
        });
      }

      if (!targetUser) {
        res.status(404).json({
          success: false,
          message: 'User not found',
        });
        return;
      }

      // Do not allow the last Admin to be demoted
      if (targetUser.role === 'admin' && role !== 'admin') {
        const adminCount = await usersCollection.countDocuments({
          role: 'admin',
        });

        if (adminCount <= 1) {
          res.status(400).json({
            success: false,
            message: 'The last Admin cannot be demoted',
          });
          return;
        }
      }

      const userFilter = targetUser._id
        ? { _id: targetUser._id }
        : { id: userId };

      await usersCollection.updateOne(userFilter, {
        $set: {
          role,
          updatedAt: new Date(),
        },
      });

      res.status(200).json({
        success: true,
        message: `User role updated to ${role} successfully`,
      });
    } catch (error) {
      console.error('Admin role update error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to update user role',
      });
    }
  },
);

// PATCH: Activate or Deactivate a Manager
router.patch(
  '/users/:id/status',
  adminAccess,
  async (req: Request, res: Response) => {
    try {
      const idParam = req.params.id;
      const userId = typeof idParam === 'string' ? idParam : idParam?.[0];

      const { isActive } = req.body;

      if (!userId) {
        res.status(400).json({
          success: false,
          message: 'User ID is required',
        });
        return;
      }

      if (typeof isActive !== 'boolean') {
        res.status(400).json({
          success: false,
          message: 'isActive must be true or false',
        });
        return;
      }

      const usersCollection = adminDatabase.collection('user');

      let targetUser = null;

      if (ObjectId.isValid(userId)) {
        targetUser = await usersCollection.findOne({
          _id: ObjectId.createFromHexString(userId),
        });
      }

      if (!targetUser) {
        targetUser = await usersCollection.findOne({
          id: userId,
        });
      }

      if (!targetUser) {
        res.status(404).json({
          success: false,
          message: 'User not found',
        });
        return;
      }

      if (targetUser.role !== 'manager') {
        res.status(400).json({
          success: false,
          message: 'Only manager accounts can be activated or deactivated',
        });
        return;
      }

      const userFilter = targetUser._id
        ? { _id: targetUser._id }
        : { id: userId };

      await usersCollection.updateOne(userFilter, {
        $set: {
          isActive,
          updatedAt: new Date(),
        },
      });

      res.status(200).json({
        success: true,
        message: isActive
          ? 'Manager account activated successfully'
          : 'Manager account deactivated successfully',
        data: {
          userId,
          isActive,
        },
      });
    } catch (error) {
      console.error('Admin manager status update error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to update manager status',
      });
    }
  },
);

export default router;
