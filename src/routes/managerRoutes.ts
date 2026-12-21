import { Router, type Request, type Response } from 'express';
import { ObjectId, type Db } from 'mongodb';
import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const managerRoutes = Router();

let database: Db;

export function setManagerDatabase(db: Db) {
  database = db;
}

const managerAccess = [verifyToken, authorizeRoles('manager', 'admin')];

// CREATE PACKAGE
managerRoutes.post(
  '/',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const {
        name,
        description,
        category,
        image,
        pricePerPerson,
        minGuests,
        menuItems,
        additionalInfo,
      } = req.body;

      if (
        !name ||
        !description ||
        !category ||
        !image ||
        !Number.isFinite(pricePerPerson) ||
        pricePerPerson <= 0 ||
        !Number.isInteger(minGuests) ||
        minGuests <= 0 ||
        !Array.isArray(menuItems) ||
        menuItems.length === 0
      ) {
        res.status(400).json({
          success: false,
          message: 'Please provide valid package information',
        });
        return;
      }

      const packageData = {
        name: String(name).trim(),
        description: String(description).trim(),
        category: String(category).trim(),
        image: String(image).trim(),
        pricePerPerson,
        minGuests,
        menuItems,
        additionalInfo: additionalInfo || '',
        managerId: req.authUser!.id,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await database
        .collection('packages')
        .insertOne(packageData);

      res.status(201).json({
        success: true,
        message: 'Package created successfully',
        data: {
          _id: result.insertedId,
          ...packageData,
        },
      });
    } catch (error) {
      console.error('Create package error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to create package',
      });
    }
  },
);

// GET MANAGER PACKAGES
managerRoutes.get(
  '/',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const managerId = req.authUser!.id;

      const filter = req.authUser!.role === 'admin' ? {} : { managerId };

      const packages = await database
        .collection('packages')
        .find(filter)
        .sort({ createdAt: -1 })
        .toArray();

      res.status(200).json({
        success: true,
        message: 'Packages fetched successfully',
        data: packages,
      });
    } catch (error) {
      console.error('Get manager packages error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to fetch packages',
      });
    }
  },
);

// UPDATE PACKAGE
managerRoutes.patch(
  '/:id',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const idParam = req.params.id;
      const id = typeof idParam === 'string' ? idParam : idParam?.[0];

      if (!id || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: 'Invalid package ID',
        });
        return;
      }

      const filter: Record<string, unknown> = {
        _id: new ObjectId(id),
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

      const allowedFields = [
        'name',
        'description',
        'category',
        'image',
        'pricePerPerson',
        'minGuests',
        'menuItems',
        'additionalInfo',
        'isActive',
      ];

      const updateData: Record<string, unknown> = {};

      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          updateData[field] = req.body[field];
        }
      }

      if (Object.keys(updateData).length === 0) {
        res.status(400).json({
          success: false,
          message: 'No valid fields provided for update',
        });
        return;
      }

      if (
        updateData.pricePerPerson !== undefined &&
        (!Number.isFinite(updateData.pricePerPerson) ||
          Number(updateData.pricePerPerson) <= 0)
      ) {
        res.status(400).json({
          success: false,
          message: 'Invalid package price',
        });
        return;
      }

      if (
        updateData.minGuests !== undefined &&
        (!Number.isInteger(updateData.minGuests) ||
          Number(updateData.minGuests) <= 0)
      ) {
        res.status(400).json({
          success: false,
          message: 'Invalid minimum guest count',
        });
        return;
      }

      updateData.updatedAt = new Date();

      const result = await database
        .collection('packages')
        .updateOne(filter, { $set: updateData });

      if (result.matchedCount === 0) {
        res.status(404).json({
          success: false,
          message: 'Package not found or access denied',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Package updated successfully',
      });
    } catch (error) {
      console.error('Update package error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to update package',
      });
    }
  },
);

// DELETE PACKAGE
managerRoutes.delete(
  '/:id',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const idParam = req.params.id;
      const id = typeof idParam === 'string' ? idParam : idParam?.[0];

      if (!id || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: 'Invalid package ID',
        });
        return;
      }

      const filter: Record<string, unknown> = {
        _id: new ObjectId(id),
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

      const result = await database.collection('packages').deleteOne(filter);

      if (result.deletedCount === 0) {
        res.status(404).json({
          success: false,
          message: 'Package not found or access denied',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Package deleted successfully',
      });
    } catch (error) {
      console.error('Delete package error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to delete package',
      });
    }
  },
);

export default managerRoutes;
