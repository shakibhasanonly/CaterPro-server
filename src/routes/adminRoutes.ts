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

// GET: Admin Dashboard Analytics
router.get('/analytics', adminAccess, async (_req: Request, res: Response) => {
  try {
    const usersCollection = adminDatabase.collection('user');
    const packagesCollection = adminDatabase.collection('packages');
    const bookingsCollection = adminDatabase.collection('bookings');
    const transactionsCollection = adminDatabase.collection('transactions');

    // Sync historical paid bookings into transactions.
    // paymentIntentId prevents duplicate transactions.
    const paidBookings = await bookingsCollection
      .find({
        paymentStatus: 'paid',
        paymentIntentId: {
          $type: 'string',
          $ne: '',
        },
      })
      .toArray();

    for (const booking of paidBookings) {
      const paymentIntentId = String(booking.paymentIntentId);
      const now = new Date();

      await transactionsCollection.updateOne(
        { paymentIntentId },
        {
          $setOnInsert: {
            bookingId: String(booking._id),
            paymentIntentId,
            transactionId: String(booking.transactionId || paymentIntentId),
            customerId: String(booking.customerId ?? ''),
            customerName: String(booking.customerName ?? ''),
            customerEmail: String(booking.customerEmail ?? ''),
            managerId: String(booking.managerId ?? ''),
            packageName: String(booking.packageName ?? ''),
            amount: Number(booking.totalAmount ?? 0),
            currency: 'bdt',
            method: 'stripe',
            status: 'paid',
            paidAt: booking.paidAt ?? booking.updatedAt ?? now,
            createdAt: booking.createdAt ?? now,
            updatedAt: booking.updatedAt ?? now,
          },
        },
        { upsert: true },
      );
    }

    const now = new Date();
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      totalCustomers,
      totalManagers,
      totalPackages,
      totalBookings,
      totalCompletedEvents,
      revenueResult,
      monthlyRevenue,
      bookingStatusDistribution,
      popularPackages,
      managerBookingStats,
      awaitingPayment,
    ] = await Promise.all([
      usersCollection.countDocuments({ role: 'customer' }),

      usersCollection.countDocuments({ role: 'manager' }),

      packagesCollection.countDocuments({}),

      bookingsCollection.countDocuments({}),

      bookingsCollection.countDocuments({
        eventStatus: 'completed',
      }),

      transactionsCollection
        .aggregate([
          { $match: { status: 'paid' } },
          {
            $group: {
              _id: null,
              totalRevenue: { $sum: '$amount' },
              totalPaidTransactions: { $sum: 1 },
            },
          },
        ])
        .toArray(),

      transactionsCollection
        .aggregate([
          {
            $match: {
              status: 'paid',
              paidAt: {
                $gte: sixMonthsAgo,
                $lte: now,
              },
            },
          },
          {
            $group: {
              _id: {
                year: { $year: '$paidAt' },
                month: { $month: '$paidAt' },
              },
              revenue: { $sum: '$amount' },
              transactions: { $sum: 1 },
            },
          },
          { $sort: { '_id.year': 1, '_id.month': 1 } },
        ])
        .toArray(),

      bookingsCollection
        .aggregate([
          {
            $group: {
              _id: '$bookingStatus',
              count: { $sum: 1 },
            },
          },
          { $sort: { count: -1 } },
        ])
        .toArray(),

      bookingsCollection
        .aggregate([
          {
            $group: {
              _id: '$packageId',
              packageName: { $first: '$packageName' },
              totalBookings: { $sum: 1 },
              totalGuests: { $sum: '$guestCount' },
            },
          },
          { $sort: { totalBookings: -1 } },
          { $limit: 5 },
        ])
        .toArray(),

      bookingsCollection
        .aggregate([
          {
            $group: {
              _id: '$managerId',
              totalBookings: { $sum: 1 },
              completedEvents: {
                $sum: {
                  $cond: [{ $eq: ['$eventStatus', 'completed'] }, 1, 0],
                },
              },
            },
          },
          {
            $lookup: {
              from: 'user',
              let: { managerId: '$_id' },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $or: [
                        {
                          $eq: [{ $toString: '$_id' }, '$$managerId'],
                        },
                        { $eq: ['$id', '$$managerId'] },
                      ],
                    },
                  },
                },
                { $project: { name: 1, email: 1 } },
                { $limit: 1 },
              ],
              as: 'manager',
            },
          },
          {
            $addFields: {
              manager: { $arrayElemAt: ['$manager', 0] },
            },
          },
          { $sort: { totalBookings: -1 } },
          { $limit: 10 },
        ])
        .toArray(),

      bookingsCollection.countDocuments({
        bookingStatus: 'confirmed',
        eventStatus: 'completed',
        paymentStatus: { $in: ['unpaid', 'failed'] },
      }),
    ]);

    const revenue = revenueResult[0] ?? {
      totalRevenue: 0,
      totalPaidTransactions: 0,
    };

    res.status(200).json({
      success: true,
      message: 'Admin analytics fetched successfully',
      data: {
        summary: {
          totalCustomers,
          totalManagers,
          totalPackages,
          totalBookings,
          totalCompletedEvents,
          totalRevenue: revenue.totalRevenue,
          totalPaidTransactions: revenue.totalPaidTransactions,
          awaitingPayment,
        },
        monthlyRevenue,
        bookingStatusDistribution,
        popularPackages,
        managerBookingStats,
      },
    });
  } catch (error) {
    console.error('Admin analytics fetch error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch admin analytics',
    });
  }
});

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

// GET: All payment transactions with filters and pagination
router.get(
  '/transactions',
  adminAccess,
  async (req: Request, res: Response) => {
    try {
      const search =
        typeof req.query.search === 'string' ? req.query.search.trim() : '';

      const status =
        typeof req.query.status === 'string' ? req.query.status : '';

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));

      const filter: Record<string, unknown> = {};

      if (status) {
        if (!['pending', 'paid', 'failed', 'refunded'].includes(status)) {
          res.status(400).json({
            success: false,
            message: 'Invalid transaction status',
          });
          return;
        }

        filter.status = status;
      }

      if (search) {
        const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        filter.$or = [
          { customerName: { $regex: safeSearch, $options: 'i' } },
          { customerEmail: { $regex: safeSearch, $options: 'i' } },
          { packageName: { $regex: safeSearch, $options: 'i' } },
          { paymentIntentId: { $regex: safeSearch, $options: 'i' } },
          { transactionId: { $regex: safeSearch, $options: 'i' } },
        ];
      }

      const transactionsCollection = adminDatabase.collection('transactions');

      // Sync previously paid bookings into the transactions collection.
      const paidBookings = await adminDatabase
        .collection('bookings')
        .find({
          paymentStatus: 'paid',
          paymentIntentId: {
            $type: 'string',
            $ne: '',
          },
        })
        .toArray();

      for (const booking of paidBookings) {
        const paymentIntentId = String(booking.paymentIntentId);
        const now = new Date();

        await transactionsCollection.updateOne(
          { paymentIntentId },
          {
            $setOnInsert: {
              bookingId: String(booking._id),
              paymentIntentId,
              transactionId: String(booking.transactionId || paymentIntentId),
              customerId: String(booking.customerId ?? ''),
              customerName: String(booking.customerName ?? ''),
              customerEmail: String(booking.customerEmail ?? ''),
              managerId: String(booking.managerId ?? ''),
              packageName: String(booking.packageName ?? ''),
              amount: Number(booking.totalAmount ?? 0),
              currency: 'bdt',
              method: 'stripe',
              status: 'paid',
              paidAt: booking.paidAt ?? booking.updatedAt ?? now,
              createdAt: booking.createdAt ?? now,
              updatedAt: booking.updatedAt ?? now,
            },
          },
          { upsert: true },
        );
      }

      const totalTransactions =
        await transactionsCollection.countDocuments(filter);

      const transactions = await transactionsCollection
        .aggregate([
          { $match: filter },
          { $sort: { createdAt: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $lookup: {
              from: 'user',
              let: { managerId: '$managerId' },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $or: [
                        { $eq: [{ $toString: '$_id' }, '$$managerId'] },
                        { $eq: ['$id', '$$managerId'] },
                      ],
                    },
                  },
                },
                { $project: { name: 1, email: 1 } },
                { $limit: 1 },
              ],
              as: 'manager',
            },
          },
          {
            $addFields: {
              manager: { $arrayElemAt: ['$manager', 0] },
            },
          },
        ])
        .toArray();

      const summary = await transactionsCollection
        .aggregate([
          {
            $group: {
              _id: '$status',
              count: { $sum: 1 },
              amount: { $sum: '$amount' },
            },
          },
        ])
        .toArray();

      const totals = {
        totalTransactions: 0,
        totalRevenue: 0,
        pendingAmount: 0,
        failedAmount: 0,
        refundedAmount: 0,
        paidTransactions: 0,
        pendingTransactions: 0,
        failedTransactions: 0,
        refundedTransactions: 0,
      };

      for (const item of summary) {
        totals.totalTransactions += item.count;

        if (item._id === 'paid') {
          totals.totalRevenue += item.amount;
          totals.paidTransactions = item.count;
        } else if (item._id === 'pending') {
          totals.pendingAmount = item.amount;
          totals.pendingTransactions = item.count;
        } else if (item._id === 'failed') {
          totals.failedAmount = item.amount;
          totals.failedTransactions = item.count;
        } else if (item._id === 'refunded') {
          totals.refundedAmount = item.amount;
          totals.refundedTransactions = item.count;
        }
      }

      // Completed bookings that have not started payment yet
      const awaitingPayment = await adminDatabase
        .collection('bookings')
        .find({
          bookingStatus: 'confirmed',
          eventStatus: 'completed',
          paymentStatus: { $in: ['unpaid', 'failed'] },
        })
        .sort({ updatedAt: -1 })
        .toArray();

      res.status(200).json({
        success: true,
        message: 'Transactions fetched successfully',
        data: transactions,
        summary: totals,
        awaitingPayment,
        pagination: {
          totalTransactions,
          currentPage: page,
          totalPages: Math.ceil(totalTransactions / limit),
          limit,
        },
      });
    } catch (error) {
      console.error('Admin transactions fetch error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to fetch transactions',
      });
    }
  },
);

export default router;
