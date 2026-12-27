import { Router, Request, Response } from 'express';
import { Db } from 'mongodb';

const router = Router();

let categoryDatabase: Db;

export function setPublicCategoryDatabase(db: Db) {
  categoryDatabase = db;
}

// GET: Publicly fetch all active categories
router.get('/', async (_req: Request, res: Response) => {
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
    console.error('Public categories fetch error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch categories',
    });
  }
});

export default router;
