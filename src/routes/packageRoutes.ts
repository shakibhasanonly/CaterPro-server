import { Router, Request, Response } from 'express';
import { Db, ObjectId } from 'mongodb';

const router = Router();

let database: Db;

export const setPackageDatabase = (db: Db) => {
  database = db;
};

const getPackagesCollection = () => database.collection('packages');

// GET /api/packages
// Search, filter, sort and pagination
router.get('/', async (req: Request, res: Response) => {
  try {
    const {
      search = '',
      category = '',
      minPrice,
      maxPrice,
      sort = 'newest',
      page = '1',
      limit = '9',
    } = req.query;

    const currentPage = Math.max(1, Number(page) || 1);
    const pageLimit = Math.min(50, Math.max(1, Number(limit) || 9));

    const filter: Record<string, unknown> = {
      isActive: { $ne: false },
    };

    if (typeof search === 'string' && search.trim()) {
      filter.name = {
        $regex: search.trim(),
        $options: 'i',
      };
    }

    if (typeof category === 'string' && category.trim()) {
      filter.category = category.trim();
    }

    const priceFilter: Record<string, number> = {};

    if (minPrice !== undefined && Number.isFinite(Number(minPrice))) {
      priceFilter.$gte = Number(minPrice);
    }

    if (maxPrice !== undefined && Number.isFinite(Number(maxPrice))) {
      priceFilter.$lte = Number(maxPrice);
    }

    if (Object.keys(priceFilter).length > 0) {
      filter.pricePerPerson = priceFilter;
    }

    let sortOption: Record<string, 1 | -1> = {
      createdAt: -1,
    };

    if (sort === 'price-low') {
      sortOption = { pricePerPerson: 1 };
    } else if (sort === 'price-high') {
      sortOption = { pricePerPerson: -1 };
    }

    const collection = getPackagesCollection();

    const totalPackages = await collection.countDocuments(filter);

    const packages = await collection
      .find(filter)
      .sort(sortOption)
      .skip((currentPage - 1) * pageLimit)
      .limit(pageLimit)
      .toArray();

    res.status(200).json({
      success: true,
      message: 'Packages fetched successfully',
      data: packages,
      pagination: {
        currentPage,
        totalPages: Math.ceil(totalPackages / pageLimit),
        totalPackages,
        limit: pageLimit,
      },
    });
  } catch (error) {
    console.error('Get packages error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch packages',
    });
  }
});

// GET /api/packages/:id
// Get single package details
router.get('/:id', async (req: Request, res: Response) => {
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

    const packageData = await getPackagesCollection().findOne({
      _id: ObjectId.createFromHexString(id),
      isActive: { $ne: false },
    });

    if (!packageData) {
      res.status(404).json({
        success: false,
        message: 'Package not found',
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: packageData,
    });
  } catch (error) {
    console.error('Get package details error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch package details',
    });
  }
});

export default router;
