import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { toNodeHandler } from 'better-auth/node';

import { connectDatabase, database } from './config/database.js';
import { auth } from './config/auth.js';

import packageRoutes, { setPackageDatabase } from './routes/packageRoutes.js';

import managerRoutes, { setManagerDatabase } from './routes/managerRoutes.js';

import managerProfileRoutes, {
  setManagerProfileDatabase,
} from './routes/managerProfileRoutes.js';

import customerProfileRoutes, {
  setCustomerProfileDatabase,
} from './routes/customerProfileRoutes.js';

import bookingRoutes, { setBookingDatabase } from './routes/bookingRoutes.js';

import adminRoutes, { setAdminDatabase } from './routes/adminRoutes.js';

import paymentRoutes, {
  setPaymentDatabase,
  stripeWebhookHandler,
} from './routes/paymentRoutes.js';

import categoryRoutes, {
  setCategoryDatabase,
} from './routes/categoryRoutes.js';

import publicCategoryRoutes, {
  setPublicCategoryDatabase,
} from './routes/publicCategoryRoutes.js';

import { verifyToken, authorizeRoles } from './middleware/authMiddleware.js';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 5000;

async function startServer() {
  try {
    await connectDatabase();

    app.use(
      cors({
        origin: process.env.CLIENT_URL || 'http://localhost:3000',
        credentials: true,
      }),
    );

    // BetterAuth handler MUST be before express.json()
    app.all('/api/auth/{*any}', toNodeHandler(auth));

    // Stripe Webhook MUST be before express.json()
    app.post(
      '/api/payments/webhook',
      express.raw({ type: 'application/json' }),
      stripeWebhookHandler,
    );

    // Body parser for normal JSON APIs
    app.use(express.json());

    // Initialize databases
    setPackageDatabase(database);
    setManagerDatabase(database);
    setManagerProfileDatabase(database);
    setCustomerProfileDatabase(database);
    setBookingDatabase(database);
    setAdminDatabase(database);
    setPaymentDatabase(database);
    setCategoryDatabase(database);
    setPublicCategoryDatabase(database);

    // Health Check
    app.get('/', (_req, res) => {
      res.status(200).json({
        success: true,
        message: 'CaterPro Server is Running!',
        database: database.databaseName,
      });
    });

    // JWT Protected Route
    app.get('/api/protected', verifyToken, (req, res) => {
      res.status(200).json({
        success: true,
        message: 'JWT authentication successful!',
        user: req.authUser,
      });
    });

    // Manager/Admin Test Route
    app.get(
      '/api/manager-test',
      verifyToken,
      authorizeRoles('manager', 'admin'),
      (req, res) => {
        res.status(200).json({
          success: true,
          message: 'Role authorization successful!',
          user: req.authUser,
        });
      },
    );

    // API Routes
    app.use('/api/packages', packageRoutes);
    app.use('/api/manager/packages', managerRoutes);
    app.use('/api/manager/profile', managerProfileRoutes);
    app.use('/api/customer/profile', customerProfileRoutes);
    app.use('/api/bookings', bookingRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/admin/categories', categoryRoutes);

    // Public categories - no login required
    app.use('/api/categories', publicCategoryRoutes);

    app.use('/api/payments', paymentRoutes);

    // 404 Handler
    app.use((_req, res) => {
      res.status(404).json({
        success: false,
        message: 'API route not found',
      });
    });

    app.listen(PORT, () => {
      console.log(`CaterPro Server running on port ${PORT}`);
      console.log(`Auth API: http://localhost:${PORT}/api/auth/ok`);
      console.log(`Package API: http://localhost:${PORT}/api/packages`);
      console.log(
        `Manager Package API: http://localhost:${PORT}/api/manager/packages`,
      );
      console.log(
        `Manager Profile API: http://localhost:${PORT}/api/manager/profile`,
      );
      console.log(
        `Customer Profile API: http://localhost:${PORT}/api/customer/profile`,
      );
      console.log(`Booking API: http://localhost:${PORT}/api/bookings`);
      console.log(`Admin API: http://localhost:${PORT}/api/admin/users`);
      console.log(
        `Admin Category API: http://localhost:${PORT}/api/admin/categories`,
      );
      console.log(
        `Public Category API: http://localhost:${PORT}/api/categories`,
      );
      console.log(`Payment API: http://localhost:${PORT}/api/payments`);
      console.log(
        `Stripe Webhook: http://localhost:${PORT}/api/payments/webhook`,
      );
      console.log(`Protected API: http://localhost:${PORT}/api/protected`);
    });
  } catch (error) {
    console.error('Server startup failed:', error);
    process.exit(1);
  }
}

startServer();
