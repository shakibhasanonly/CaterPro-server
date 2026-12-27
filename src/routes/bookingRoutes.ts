import { Router, type Request, type Response } from 'express';
import { ObjectId, type Db } from 'mongodb';
import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const bookingRoutes = Router();

let database: Db;

export function setBookingDatabase(db: Db) {
  database = db;
}

const customerAccess = [verifyToken, authorizeRoles('customer')];
const managerAccess = [verifyToken, authorizeRoles('manager', 'admin')];

// CREATE BOOKING
bookingRoutes.post(
  '/',
  ...customerAccess,
  async (req: Request, res: Response) => {
    try {
      const {
        packageId,
        eventDate,
        eventLocation,
        guestCount,
        specialInstructions,
      } = req.body;

      if (
        typeof packageId !== 'string' ||
        !ObjectId.isValid(packageId) ||
        typeof eventDate !== 'string' ||
        typeof eventLocation !== 'string' ||
        !eventLocation.trim() ||
        !Number.isInteger(guestCount) ||
        guestCount <= 0 ||
        (specialInstructions !== undefined &&
          typeof specialInstructions !== 'string')
      ) {
        res.status(400).json({
          success: false,
          message: 'Please provide valid booking information',
        });
        return;
      }

      const parsedDate = new Date(eventDate);

      if (Number.isNaN(parsedDate.getTime()) || parsedDate <= new Date()) {
        res.status(400).json({
          success: false,
          message: 'Event date must be in the future',
        });
        return;
      }

      const packageData = await database.collection('packages').findOne({
        _id: new ObjectId(packageId),
        isActive: { $ne: false },
      });

      if (!packageData) {
        res.status(404).json({
          success: false,
          message: 'Package not found or unavailable',
        });
        return;
      }

      if (
        typeof packageData.pricePerPerson !== 'number' ||
        !Number.isFinite(packageData.pricePerPerson) ||
        packageData.pricePerPerson <= 0
      ) {
        res.status(400).json({
          success: false,
          message: 'Package price is invalid',
        });
        return;
      }

      if (
        typeof packageData.minGuests === 'number' &&
        guestCount < packageData.minGuests
      ) {
        res.status(400).json({
          success: false,
          message: `Minimum ${packageData.minGuests} guests are required`,
        });
        return;
      }

      // Calculate amount on the server.
      const totalAmount = packageData.pricePerPerson * guestCount;

      const now = new Date();

      const bookingData = {
        customerId: req.authUser!.id,
        customerName: req.authUser!.name,
        customerEmail: req.authUser!.email,

        managerId: String(packageData.managerId),

        packageId: packageData._id,
        packageName: packageData.name,
        packageImage: packageData.image,
        pricePerPerson: packageData.pricePerPerson,
        menuItems: packageData.menuItems ?? [],

        eventDate: parsedDate,
        eventLocation: eventLocation.trim(),
        guestCount,
        specialInstructions: specialInstructions?.trim() || '',

        totalAmount,

        bookingStatus: 'pending',
        eventStatus: 'not_started',
        paymentStatus: 'unpaid',

        createdAt: now,
        updatedAt: now,
      };

      const result = await database
        .collection('bookings')
        .insertOne(bookingData);

      res.status(201).json({
        success: true,
        message: 'Booking request submitted successfully',
        data: {
          _id: result.insertedId,
          ...bookingData,
        },
      });
    } catch (error) {
      console.error('Create booking error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to create booking',
      });
    }
  },
);

// GET BOOKINGS
// Customer: own bookings
// Manager: assigned bookings
// Admin: all bookings
bookingRoutes.get('/', verifyToken, async (req: Request, res: Response) => {
  try {
    const user = req.authUser!;

    const filter: Record<string, unknown> = {};

    if (user.role === 'customer') {
      filter.customerId = user.id;
    } else if (user.role === 'manager') {
      filter.managerId = user.id;
    } else if (user.role !== 'admin') {
      res.status(403).json({
        success: false,
        message: 'Access denied',
      });
      return;
    }

    const bookings = await database
      .collection('bookings')
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: 'Bookings fetched successfully',
      data: bookings,
    });
  } catch (error) {
    console.error('Get bookings error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch bookings',
    });
  }
});

// GET SINGLE BOOKING
bookingRoutes.get('/:id', verifyToken, async (req: Request, res: Response) => {
  try {
    const idParam = req.params.id;
    const id = typeof idParam === 'string' ? idParam : idParam?.[0];

    if (!id || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: 'Invalid booking ID',
      });
      return;
    }

    const user = req.authUser!;

    const booking = await database.collection('bookings').findOne({
      _id: new ObjectId(id),
    });

    if (!booking) {
      res.status(404).json({
        success: false,
        message: 'Booking not found',
      });
      return;
    }

    const hasAccess =
      user.role === 'admin' ||
      (user.role === 'customer' && booking.customerId === user.id) ||
      (user.role === 'manager' && booking.managerId === user.id);

    if (!hasAccess) {
      res.status(403).json({
        success: false,
        message: 'You do not have permission to view this booking',
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: booking,
    });
  } catch (error) {
    console.error('Get booking details error:', error);

    res.status(500).json({
      success: false,
      message: 'Failed to fetch booking details',
    });
  }
});

// CUSTOMER CANCEL PENDING BOOKING
bookingRoutes.patch(
  '/:id/cancel',
  ...customerAccess,
  async (req: Request, res: Response) => {
    try {
      const idParam = req.params.id;
      const id = typeof idParam === 'string' ? idParam : idParam?.[0];

      if (!id || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: 'Invalid booking ID',
        });
        return;
      }

      const result = await database.collection('bookings').updateOne(
        {
          _id: new ObjectId(id),
          customerId: req.authUser!.id,
          bookingStatus: 'pending',
        },
        {
          $set: {
            bookingStatus: 'cancelled',
            updatedAt: new Date(),
          },
        },
      );

      if (result.matchedCount === 0) {
        res.status(404).json({
          success: false,
          message: 'Pending booking not found or cannot be cancelled',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Booking cancelled successfully',
      });
    } catch (error) {
      console.error('Cancel booking error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to cancel booking',
      });
    }
  },
);

// MANAGER ACCEPT / REJECT BOOKING
bookingRoutes.patch(
  '/:id/status',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const idParam = req.params.id;
      const id = typeof idParam === 'string' ? idParam : idParam?.[0];

      const { bookingStatus } = req.body;

      if (!id || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: 'Invalid booking ID',
        });
        return;
      }

      if (!['confirmed', 'rejected'].includes(bookingStatus)) {
        res.status(400).json({
          success: false,
          message: 'Booking status must be confirmed or rejected',
        });
        return;
      }

      const filter: Record<string, unknown> = {
        _id: new ObjectId(id),
        bookingStatus: 'pending',
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

      const result = await database.collection('bookings').updateOne(filter, {
        $set: {
          bookingStatus,
          updatedAt: new Date(),
        },
      });

      if (result.matchedCount === 0) {
        res.status(404).json({
          success: false,
          message: 'Pending booking not found or access denied',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: `Booking ${bookingStatus} successfully`,
      });
    } catch (error) {
      console.error('Update booking status error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to update booking status',
      });
    }
  },
);

// MANAGER UPDATE EVENT STATUS
// not_started -> preparation -> in_progress -> completed
bookingRoutes.patch(
  '/:id/event-status',
  ...managerAccess,
  async (req: Request, res: Response) => {
    try {
      const idParam = req.params.id;
      const id = typeof idParam === 'string' ? idParam : idParam?.[0];

      const { eventStatus } = req.body;

      if (!id || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: 'Invalid booking ID',
        });
        return;
      }

      const allowedStatuses = ['preparation', 'in_progress', 'completed'];

      if (!allowedStatuses.includes(eventStatus)) {
        res.status(400).json({
          success: false,
          message: 'Invalid event status',
        });
        return;
      }

      const filter: Record<string, unknown> = {
        _id: new ObjectId(id),
        bookingStatus: 'confirmed',
      };

      if (req.authUser!.role !== 'admin') {
        filter.managerId = req.authUser!.id;
      }

      const booking = await database.collection('bookings').findOne(filter);

      if (!booking) {
        res.status(404).json({
          success: false,
          message: 'Confirmed booking not found or access denied',
        });
        return;
      }

      const currentStatus = booking.eventStatus;

      const allowedTransitions: Record<string, string> = {
        not_started: 'preparation',
        preparation: 'in_progress',
        in_progress: 'completed',
      };

      if (allowedTransitions[currentStatus] !== eventStatus) {
        res.status(400).json({
          success: false,
          message: `Invalid status transition. Current status: ${currentStatus}`,
        });
        return;
      }

      const result = await database.collection('bookings').updateOne(
        {
          _id: new ObjectId(id),
          bookingStatus: 'confirmed',
          eventStatus: currentStatus,
          ...(req.authUser!.role !== 'admin'
            ? { managerId: req.authUser!.id }
            : {}),
        },
        {
          $set: {
            eventStatus,
            updatedAt: new Date(),
          },
        },
      );

      if (result.modifiedCount === 0) {
        res.status(409).json({
          success: false,
          message: 'Booking status was changed. Please refresh and try again.',
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: `Event status updated to ${eventStatus}`,
        data: {
          bookingId: id,
          eventStatus,
        },
      });
    } catch (error) {
      console.error('Update event status error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to update event status',
      });
    }
  },
);

export default bookingRoutes;
