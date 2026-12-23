import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { toNodeHandler } from 'better-auth/node';

import { connectDatabase, database } from './config/database.js';
import { auth } from './config/auth.js';

import packageRoutes, { setPackageDatabase } from './routes/packageRoutes.js';

import managerRoutes, { setManagerDatabase } from './routes/managerRoutes.js';

import bookingRoutes, { setBookingDatabase } from './routes/bookingRoutes.js';

import adminRoutes, { setAdminDatabase } from './routes/adminRoutes.js';

import paymentRoutes, { setPaymentDatabase } from './routes/paymentRoutes.js';

import categoryRoutes, {
  setCategoryDatabase,
} from './routes/categoryRoutes.js';

import { verifyToken, authorizeRoles } from './middleware/authMiddleware.js';

dotenv.config();

const app = express();

const PORT = Number(process.env.PORT) || 5000;

async function startServer() {
  try {
    // Connect MongoDB
    await connectDatabase();

    // Configure CORS
    app.use(
      cors({
        origin: process.env.CLIENT_URL || 'http://localhost:3000',
        credentials: true,
      }),
    );

    // BetterAuth handler MUST be before express.json()
    app.all('/api/auth/{*any}', toNodeHandler(auth));

    // Body parser
    app.use(express.json());

    // Initialize databases
    setPackageDatabase(database);
    setManagerDatabase(database);
    setBookingDatabase(database);
    setAdminDatabase(database);
    setPaymentDatabase(database);
    setCategoryDatabase(database);

    // Health Check
    app.get('/', (_req, res) => {
      res.status(200).json({
        success: true,
        message: 'CaterPro Server is Running!',
        database: database.databaseName,
      });
    });

    // Protected Test API
    app.get('/api/protected', verifyToken, (req, res) => {
      res.status(200).json({
        success: true,
        message: 'JWT authentication successful!',
        user: req.authUser,
      });
    });

    // Manager/Admin Test API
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

    // Public Package API
    app.use('/api/packages', packageRoutes);

    // Manager Package CRUD API
    app.use('/api/manager/packages', managerRoutes);

    // Customer, Manager and Admin Booking API
    app.use('/api/bookings', bookingRoutes);

    // Admin User Management API
    app.use('/api/admin', adminRoutes);

    // Admin Category Management API
    app.use('/api/admin/categories', categoryRoutes);

    // Customer Payment API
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

      console.log(`Booking API: http://localhost:${PORT}/api/bookings`);
      console.log(`Admin API: http://localhost:${PORT}/api/admin/users`);

      console.log(
        `Admin Category API: http://localhost:${PORT}/api/admin/categories`,
      );

      console.log(`Payment API: http://localhost:${PORT}/api/payments`);
      console.log(`Protected API: http://localhost:${PORT}/api/protected`);
    });
  } catch (error) {
    console.error('Server startup failed:', error);
    process.exit(1);
  }
}

startServer();
