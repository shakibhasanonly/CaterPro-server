import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const managerProfileRoutes = Router();

let database: Db;

export function setManagerProfileDatabase(db: Db) {
  database = db;
}

const managerAccess = [verifyToken, authorizeRoles('manager', 'admin')];

// GET MANAGER PROFILE
managerProfileRoutes.get(
  '/',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const userId = req.authUser!.id;
      const userEmail = req.authUser!.email;

      // Find user by authenticated email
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
          },
        },
      );

      if (!user) {
        res.status(404).json({
          success: false,
          message: 'Manager account not found',
        });
        return;
      }

      const businessProfile = await database
        .collection('managerProfiles')
        .findOne({ managerId: userId }, { projection: { _id: 0 } });

      res.status(200).json({
        success: true,
        message: 'Manager profile fetched successfully',
        data: {
          personal: user,
          business: businessProfile
            ? {
                businessName: businessProfile.businessName || '',
                description: businessProfile.description || '',
                contactNumber: businessProfile.contactNumber || '',
                address: businessProfile.address || '',
                businessImage: businessProfile.businessImage || '',
              }
            : {
                businessName: '',
                description: '',
                contactNumber: '',
                address: '',
                businessImage: '',
              },
        },
      });
    } catch (error) {
      console.error('Get manager profile error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to fetch manager profile',
      });
    }
  },
);

// UPDATE MANAGER PROFILE
managerProfileRoutes.patch(
  '/',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const userId = req.authUser!.id;
      const userEmail = req.authUser!.email;

      const {
        name,
        image,
        businessName,
        description,
        contactNumber,
        address,
        businessImage,
      } = req.body;

      const personalUpdates: Record<string, string> = {};
      const businessUpdates: Record<string, string> = {};

      if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
          res.status(400).json({
            success: false,
            message: 'Please provide a valid personal name',
          });
          return;
        }

        personalUpdates.name = name.trim();
      }

      if (image !== undefined) {
        if (typeof image !== 'string') {
          res.status(400).json({
            success: false,
            message: 'Invalid profile image URL',
          });
          return;
        }

        personalUpdates.image = image.trim();
      }

      const businessFields = {
        businessName,
        description,
        contactNumber,
        address,
        businessImage,
      };

      for (const [field, value] of Object.entries(businessFields)) {
        if (value !== undefined) {
          if (typeof value !== 'string') {
            res.status(400).json({
              success: false,
              message: `Invalid ${field}`,
            });
            return;
          }

          businessUpdates[field] = value.trim();
        }
      }

      if (
        Object.keys(personalUpdates).length === 0 &&
        Object.keys(businessUpdates).length === 0
      ) {
        res.status(400).json({
          success: false,
          message: 'No profile information provided for update',
        });
        return;
      }

      // Update personal information by authenticated email
      if (Object.keys(personalUpdates).length > 0) {
        const result = await database.collection('user').updateOne(
          { email: userEmail },
          {
            $set: {
              ...personalUpdates,
              updatedAt: new Date(),
            },
          },
        );

        if (result.matchedCount === 0) {
          res.status(404).json({
            success: false,
            message: 'Manager account not found',
          });
          return;
        }
      }

      // Update or create business profile
      if (Object.keys(businessUpdates).length > 0) {
        await database.collection('managerProfiles').updateOne(
          { managerId: userId },
          {
            $set: {
              managerId: userId,
              ...businessUpdates,
              updatedAt: new Date(),
            },
            $setOnInsert: {
              createdAt: new Date(),
            },
          },
          { upsert: true },
        );
      }

      res.status(200).json({
        success: true,
        message: 'Manager profile updated successfully',
      });
    } catch (error) {
      console.error('Update manager profile error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to update manager profile',
      });
    }
  },
);

export default managerProfileRoutes;
