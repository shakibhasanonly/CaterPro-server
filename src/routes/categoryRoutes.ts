import { Router, Request, Response } from 'express';
import { Db, ObjectId } from 'mongodb';

import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const router = Router();

let categoryDatabase: Db;

export function setCategoryDatabase(db: Db) {
  categoryDatabase = db;
}

const adminAccess = [verifyToken, authorizeRoles('admin')];

// GET: Get all categories
router.get('/', adminAccess, async (_req: Request, res: Response) => {
  try {
    const categories = await categoryDatabase
      .collection('categories')
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: 'Categories fetched successfully',
      data: categories,
    });
  } catch (error) {
    console.error('Categories fetch error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch categories',
    });
  }
});

// POST: Create a category
router.post('/', adminAccess, async (req: Request, res: Response) => {
  try {
    const { name, description, image, icon } = req.body;

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof description !== 'string' ||
      !description.trim()
    ) {
      res.status(400).json({
        success: false,
        message: 'Category name and description are required',
      });
      return;
    }

    const categoriesCollection = categoryDatabase.collection('categories');

    const existingCategory = await categoriesCollection.findOne({
      name: {
        $regex: `^${name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
        $options: 'i',
      },
    });

    if (existingCategory) {
      res.status(409).json({
        success: false,
        message: 'A category with this name already exists',
      });
      return;
    }

    const now = new Date();

    const category = {
      name: name.trim(),
      description: description.trim(),
      image: typeof image === 'string' ? image.trim() : '',
      icon: typeof icon === 'string' ? icon.trim() : '',
      createdAt: now,
      updatedAt: now,
    };

    const result = await categoriesCollection.insertOne(category);

    res.status(201).json({
      success: true,
      message: 'Category created successfully',
      data: {
        ...category,
        _id: result.insertedId,
      },
    });
  } catch (error) {
    console.error('Category creation error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to create category',
    });
  }
});

// PATCH: Update a category
router.patch('/:id', adminAccess, async (req: Request, res: Response) => {
  try {
    const idParam = req.params.id;
    const categoryId = typeof idParam === 'string' ? idParam : idParam?.[0];

    if (!categoryId || !ObjectId.isValid(categoryId)) {
      res.status(400).json({
        success: false,
        message: 'Invalid category ID',
      });
      return;
    }

    const { name, description, image, icon } = req.body;

    if (
      (name !== undefined && (typeof name !== 'string' || !name.trim())) ||
      (description !== undefined &&
        (typeof description !== 'string' || !description.trim())) ||
      (image !== undefined && typeof image !== 'string') ||
      (icon !== undefined && typeof icon !== 'string')
    ) {
      res.status(400).json({
        success: false,
        message: 'Invalid category information',
      });
      return;
    }

    const categoriesCollection = categoryDatabase.collection('categories');
    const objectId = ObjectId.createFromHexString(categoryId);

    const existingCategory = await categoriesCollection.findOne({
      _id: objectId,
    });

    if (!existingCategory) {
      res.status(404).json({
        success: false,
        message: 'Category not found',
      });
      return;
    }

    if (name !== undefined) {
      const duplicate = await categoriesCollection.findOne({
        _id: { $ne: objectId },
        name: {
          $regex: `^${name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
          $options: 'i',
        },
      });

      if (duplicate) {
        res.status(409).json({
          success: false,
          message: 'Another category with this name already exists',
        });
        return;
      }
    }

    const updates: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (name !== undefined) updates.name = name.trim();
    if (description !== undefined) updates.description = description.trim();
    if (image !== undefined) updates.image = image.trim();
    if (icon !== undefined) updates.icon = icon.trim();

    await categoriesCollection.updateOne({ _id: objectId }, { $set: updates });

    const updatedCategory = await categoriesCollection.findOne({
      _id: objectId,
    });

    res.status(200).json({
      success: true,
      message: 'Category updated successfully',
      data: updatedCategory,
    });
  } catch (error) {
    console.error('Category update error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to update category',
    });
  }
});

// DELETE: Delete a category
router.delete('/:id', adminAccess, async (req: Request, res: Response) => {
  try {
    const idParam = req.params.id;
    const categoryId = typeof idParam === 'string' ? idParam : idParam?.[0];

    if (!categoryId || !ObjectId.isValid(categoryId)) {
      res.status(400).json({
        success: false,
        message: 'Invalid category ID',
      });
      return;
    }

    const objectId = ObjectId.createFromHexString(categoryId);

    const categoriesCollection = categoryDatabase.collection('categories');

    const category = await categoriesCollection.findOne({
      _id: objectId,
    });

    if (!category) {
      res.status(404).json({
        success: false,
        message: 'Category not found',
      });
      return;
    }

    const linkedPackage = await categoryDatabase
      .collection('packages')
      .findOne({
        category: category.name,
      });

    if (linkedPackage) {
      res.status(400).json({
        success: false,
        message:
          'This category is currently used by packages and cannot be deleted',
      });
      return;
    }

    await categoriesCollection.deleteOne({
      _id: objectId,
    });

    res.status(200).json({
      success: true,
      message: 'Category deleted successfully',
    });
  } catch (error) {
    console.error('Category deletion error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to delete category',
    });
  }
});

export default router;
