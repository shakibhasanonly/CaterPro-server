import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const customerProfileRoutes = Router();

let database: Db;

export function setCustomerProfileDatabase(db: Db) {
  database = db;
}

const customerAccess = [verifyToken, authorizeRoles('customer')];

// GET CUSTOMER PROFILE
customerProfileRoutes.get(
  '/',
  ...customerAccess,
  async (req: Request, res: Response) => {
    try {
      const userEmail = req.authUser!.email;

      const user = await database.collection('user').findOne(
        { email: userEmail },
        {
          projection: {
            _id: 0,
            id: 1,
            name: 1,
            email: 1,
            image: 1,
            role: 1,
            phone: 1,
            contactNumber: 1,
          },
        },
      );

      if (!user) {
        res.status(404).json({
          success: false,
          message: 'Customer account not found',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Customer profile fetched successfully',
        data: {
          name: user.name || '',
          email: user.email || '',
          image: user.image || '',
          role: user.role || 'customer',
          contactNumber: user.contactNumber || user.phone || '',
        },
      });
    } catch (error) {
      console.error('Get customer profile error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to fetch customer profile',
      });
    }
  },
);

// UPDATE CUSTOMER PROFILE
customerProfileRoutes.patch(
  '/',
  ...customerAccess,
  async (req: Request, res: Response) => {
    try {
      const userEmail = req.authUser!.email;

      const { name, image, contactNumber } = req.body;

      const updates: Record<string, string | Date> = {};

      if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
          res.status(400).json({
            success: false,
            message: 'Please provide a valid full name',
          });
          return;
        }

        updates.name = name.trim();
      }

      if (image !== undefined) {
        if (typeof image !== 'string') {
          res.status(400).json({
            success: false,
            message: 'Invalid profile image URL',
          });
          return;
        }

        updates.image = image.trim();
      }

      if (contactNumber !== undefined) {
        if (typeof contactNumber !== 'string') {
          res.status(400).json({
            success: false,
            message: 'Invalid contact number',
          });
          return;
        }

        updates.contactNumber = contactNumber.trim();
      }

      if (Object.keys(updates).length === 0) {
        res.status(400).json({
          success: false,
          message: 'No profile information provided for update',
        });
        return;
      }

      updates.updatedAt = new Date();

      const result = await database
        .collection('user')
        .updateOne({ email: userEmail }, { $set: updates });

      if (result.matchedCount === 0) {
        res.status(404).json({
          success: false,
          message: 'Customer account not found',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Customer profile updated successfully',
      });
    } catch (error) {
      console.error('Update customer profile error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to update customer profile',
      });
    }
  },
);

export default customerProfileRoutes;
