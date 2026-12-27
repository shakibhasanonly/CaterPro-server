import { Router, type Request, type Response } from 'express';
import { ObjectId, type Db } from 'mongodb';
import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const managerRoutes = Router();

let database: Db;

export function setManagerDatabase(db: Db) {
  database = db;
}

const managerAccess = [verifyToken, authorizeRoles('manager', 'admin')];

const validText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

// Validate both legacy string items and structured menu items.
const validateMenuItems = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(item => {
    // Backward compatibility with existing string menu items.
    if (typeof item === 'string') {
      return item.trim().length > 0;
    }

    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return false;
    }

    const menuItem = item as Record<string, unknown>;

    return (
      validText(menuItem.name) &&
      validText(menuItem.description) &&
      validText(menuItem.category) &&
      (menuItem.image === undefined || typeof menuItem.image === 'string')
    );
  });

// Normalize menu items before saving.
const normalizeMenuItems = (items: unknown[]) =>
  items.map(item => {
    // Keep old string menu items working.
    if (typeof item === 'string') {
      return item.trim();
    }

    const menuItem = item as Record<string, unknown>;

    return {
      name: (menuItem.name as string).trim(),
      description: (menuItem.description as string).trim(),
      category: (menuItem.category as string).trim(),
      ...(typeof menuItem.image === 'string' && menuItem.image.trim()
        ? { image: menuItem.image.trim() }
        : {}),
    };
  });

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
        !validText(name) ||
        !validText(description) ||
        !validText(category) ||
        !validText(image) ||
        typeof pricePerPerson !== 'number' ||
        !Number.isFinite(pricePerPerson) ||
        pricePerPerson <= 0 ||
        !Number.isInteger(minGuests) ||
        minGuests <= 0 ||
        !validateMenuItems(menuItems) ||
        (additionalInfo !== undefined && typeof additionalInfo !== 'string')
      ) {
        res.status(400).json({
          success: false,
          message: 'Please provide valid package information',
        });
        return;
      }

      const packageData = {
        name: name.trim(),
        description: description.trim(),
        category: category.trim(),
        image: image.trim(),
        pricePerPerson,
        minGuests,
        menuItems: normalizeMenuItems(menuItems),
        additionalInfo: additionalInfo?.trim() || '',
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
        data: { _id: result.insertedId, ...packageData },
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
      const filter =
        req.authUser!.role === 'admin' ? {} : { managerId: req.authUser!.id };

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

      if ('name' in updateData && !validText(updateData.name)) {
        res.status(400).json({
          success: false,
          message: 'Invalid package name',
        });
        return;
      }

      if ('description' in updateData && !validText(updateData.description)) {
        res.status(400).json({
          success: false,
          message: 'Invalid package description',
        });
        return;
      }

      if ('category' in updateData && !validText(updateData.category)) {
        res.status(400).json({
          success: false,
          message: 'Invalid package category',
        });
        return;
      }

      if ('image' in updateData && !validText(updateData.image)) {
        res.status(400).json({
          success: false,
          message: 'Invalid package image',
        });
        return;
      }

      if (
        'pricePerPerson' in updateData &&
        (typeof updateData.pricePerPerson !== 'number' ||
          !Number.isFinite(updateData.pricePerPerson) ||
          updateData.pricePerPerson <= 0)
      ) {
        res.status(400).json({
          success: false,
          message: 'Invalid package price',
        });
        return;
      }

      if (
        'minGuests' in updateData &&
        (!Number.isInteger(updateData.minGuests) ||
          Number(updateData.minGuests) <= 0)
      ) {
        res.status(400).json({
          success: false,
          message: 'Invalid minimum guest count',
        });
        return;
      }

      if (
        'menuItems' in updateData &&
        !validateMenuItems(updateData.menuItems)
      ) {
        res.status(400).json({
          success: false,
          message: 'Menu items must contain valid menu information',
        });
        return;
      }

      if (
        'additionalInfo' in updateData &&
        typeof updateData.additionalInfo !== 'string'
      ) {
        res.status(400).json({
          success: false,
          message: 'Invalid additional information',
        });
        return;
      }

      if (
        'isActive' in updateData &&
        typeof updateData.isActive !== 'boolean'
      ) {
        res.status(400).json({
          success: false,
          message: 'Invalid package status',
        });
        return;
      }

      for (const field of [
        'name',
        'description',
        'category',
        'image',
        'additionalInfo',
      ]) {
        if (typeof updateData[field] === 'string') {
          updateData[field] = (updateData[field] as string).trim();
        }
      }

      if (Array.isArray(updateData.menuItems)) {
        updateData.menuItems = normalizeMenuItems(updateData.menuItems);
      }

      updateData.updatedAt = new Date();

      const filter: Record<string, unknown> = {
        _id: new ObjectId(id),
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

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

// RESTORE ARCHIVED PACKAGE
managerRoutes.patch(
  '/:id/restore',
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
        isActive: false,
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

      const result = await database.collection('packages').updateOne(filter, {
        $set: {
          isActive: true,
          updatedAt: new Date(),
        },
        $unset: {
          archivedAt: '',
        },
      });

      if (result.matchedCount === 0) {
        res.status(404).json({
          success: false,
          message: 'Archived package not found or access denied',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Package restored successfully',
      });
    } catch (error) {
      console.error('Restore package error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to restore package',
      });
    }
  },
);

// ARCHIVE PACKAGE (SOFT DELETE)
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
        isActive: { $ne: false },
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

      const result = await database.collection('packages').updateOne(filter, {
        $set: {
          isActive: false,
          archivedAt: new Date(),
          updatedAt: new Date(),
        },
      });

      if (result.matchedCount === 0) {
        res.status(404).json({
          success: false,
          message: 'Active package not found or access denied',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message:
          'Package archived successfully. Existing booking records are preserved.',
      });
    } catch (error) {
      console.error('Archive package error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to archive package',
      });
    }
  },
);

// PERMANENTLY DELETE ARCHIVED PACKAGE
managerRoutes.delete(
  '/:id/permanent',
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
        isActive: false,
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

      const packageData = await database.collection('packages').findOne(filter);

      if (!packageData) {
        res.status(404).json({
          success: false,
          message: 'Archived package not found or access denied',
        });
        return;
      }

      const existingBooking = await database.collection('bookings').findOne({
        packageId: id,
      });

      if (existingBooking) {
        res.status(409).json({
          success: false,
          message:
            'This package has booking records and cannot be permanently deleted.',
        });
        return;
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
        message: 'Package permanently deleted successfully',
      });
    } catch (error) {
      console.error('Permanent delete package error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to permanently delete package',
      });
    }
  },
);

export default managerRoutes;
