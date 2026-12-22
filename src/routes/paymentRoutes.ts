import { Router, type Request, type Response } from 'express';
import { ObjectId, type Db } from 'mongodb';
import Stripe from 'stripe';
import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const paymentRoutes = Router();

let database: Db;
let stripe: Stripe;

// Initialize database and Stripe after dotenv is loaded.
export function setPaymentDatabase(db: Db) {
  database = db;

  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;

  if (!stripeSecretKey) {
    throw new Error('STRIPE_SECRET_KEY is missing from server .env');
  }

  stripe = new Stripe(stripeSecretKey);
}

const customerAccess = [verifyToken, authorizeRoles('customer')];

// CREATE PAYMENT INTENT
paymentRoutes.post(
  '/create-intent',
  ...customerAccess,
  async (req: Request, res: Response) => {
    try {
      const { bookingId } = req.body;

      if (typeof bookingId !== 'string' || !ObjectId.isValid(bookingId)) {
        res.status(400).json({
          success: false,
          message: 'Invalid booking ID',
        });
        return;
      }

      const booking = await database.collection('bookings').findOne({
        _id: new ObjectId(bookingId),
        customerId: req.authUser!.id,
      });

      if (!booking) {
        res.status(404).json({
          success: false,
          message: 'Booking not found',
        });
        return;
      }

      if (
        booking.bookingStatus !== 'confirmed' ||
        booking.eventStatus !== 'completed'
      ) {
        res.status(400).json({
          success: false,
          message: 'Payment is available only after event completion',
        });
        return;
      }

      if (booking.paymentStatus === 'paid') {
        res.status(400).json({
          success: false,
          message: 'This booking has already been paid',
        });
        return;
      }

      const amount = Math.round(Number(booking.totalAmount) * 100);

      if (!Number.isSafeInteger(amount) || amount <= 0) {
        res.status(400).json({
          success: false,
          message: 'Invalid booking amount',
        });
        return;
      }

      // Reuse an existing active PaymentIntent.
      if (booking.paymentIntentId) {
        const existingIntent = await stripe.paymentIntents.retrieve(
          booking.paymentIntentId,
        );

        if (existingIntent.status === 'succeeded') {
          await database.collection('bookings').updateOne(
            {
              _id: booking._id,
              customerId: req.authUser!.id,
              paymentIntentId: existingIntent.id,
              paymentStatus: { $ne: 'paid' },
            },
            {
              $set: {
                paymentStatus: 'paid',
                transactionId: existingIntent.id,
                paidAt: new Date(),
                updatedAt: new Date(),
              },
            },
          );

          res.status(200).json({
            success: true,
            message: 'Payment was already completed',
            data: {
              transactionId: existingIntent.id,
              paymentStatus: 'paid',
            },
          });
          return;
        }

        if (
          existingIntent.status !== 'canceled' &&
          existingIntent.status !== 'succeeded'
        ) {
          res.status(200).json({
            success: true,
            message: 'Payment session retrieved',
            data: {
              clientSecret: existingIntent.client_secret,
              paymentIntentId: existingIntent.id,
              amount: booking.totalAmount,
              currency: 'bdt',
            },
          });
          return;
        }
      }

      const paymentIntent = await stripe.paymentIntents.create({
        amount,
        currency: 'bdt',
        automatic_payment_methods: {
          enabled: true,
        },
        description: `CaterPro booking - ${booking.packageName}`,
        metadata: {
          bookingId: booking._id.toString(),
          customerId: req.authUser!.id,
          project: 'CaterPro',
        },
      });

      const updateResult = await database.collection('bookings').updateOne(
        {
          _id: booking._id,
          customerId: req.authUser!.id,
          bookingStatus: 'confirmed',
          eventStatus: 'completed',
          paymentStatus: 'unpaid',
        },
        {
          $set: {
            paymentStatus: 'pending',
            paymentIntentId: paymentIntent.id,
            updatedAt: new Date(),
          },
        },
      );

      if (updateResult.modifiedCount === 0) {
        await stripe.paymentIntents.cancel(paymentIntent.id);

        res.status(409).json({
          success: false,
          message: 'Booking payment status changed. Please refresh.',
        });
        return;
      }

      res.status(201).json({
        success: true,
        message: 'Payment session created',
        data: {
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
          amount: booking.totalAmount,
          currency: 'bdt',
        },
      });
    } catch (error) {
      console.error('Create payment intent error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to create payment session',
      });
    }
  },
);

// VERIFY PAYMENT
paymentRoutes.post(
  '/verify',
  ...customerAccess,
  async (req: Request, res: Response) => {
    try {
      const { bookingId, paymentIntentId } = req.body;

      if (
        typeof bookingId !== 'string' ||
        !ObjectId.isValid(bookingId) ||
        typeof paymentIntentId !== 'string' ||
        !paymentIntentId.startsWith('pi_')
      ) {
        res.status(400).json({
          success: false,
          message: 'Invalid payment information',
        });
        return;
      }

      const booking = await database.collection('bookings').findOne({
        _id: new ObjectId(bookingId),
        customerId: req.authUser!.id,
      });

      if (!booking) {
        res.status(404).json({
          success: false,
          message: 'Booking not found',
        });
        return;
      }

      if (booking.paymentStatus === 'paid') {
        res.status(200).json({
          success: true,
          message: 'Payment already verified',
          data: {
            transactionId: booking.transactionId,
            paymentStatus: 'paid',
          },
        });
        return;
      }

      if (booking.paymentIntentId !== paymentIntentId) {
        res.status(400).json({
          success: false,
          message: 'Payment does not match this booking',
        });
        return;
      }

      const paymentIntent =
        await stripe.paymentIntents.retrieve(paymentIntentId);

      const expectedAmount = Math.round(Number(booking.totalAmount) * 100);

      const validPayment =
        paymentIntent.status === 'succeeded' &&
        paymentIntent.amount === expectedAmount &&
        paymentIntent.currency === 'bdt' &&
        paymentIntent.metadata.bookingId === bookingId &&
        paymentIntent.metadata.customerId === req.authUser!.id &&
        paymentIntent.metadata.project === 'CaterPro';

      if (!validPayment) {
        res.status(400).json({
          success: false,
          message: 'Payment verification failed',
        });
        return;
      }

      const result = await database.collection('bookings').updateOne(
        {
          _id: new ObjectId(bookingId),
          customerId: req.authUser!.id,
          paymentIntentId,
          paymentStatus: { $ne: 'paid' },
          bookingStatus: 'confirmed',
          eventStatus: 'completed',
        },
        {
          $set: {
            paymentStatus: 'paid',
            transactionId: paymentIntent.id,
            paidAt: new Date(),
            updatedAt: new Date(),
          },
        },
      );

      if (result.modifiedCount === 0) {
        const latestBooking = await database.collection('bookings').findOne({
          _id: new ObjectId(bookingId),
          customerId: req.authUser!.id,
        });

        if (latestBooking?.paymentStatus !== 'paid') {
          res.status(409).json({
            success: false,
            message: 'Payment status changed. Please refresh.',
          });
          return;
        }
      }

      res.status(200).json({
        success: true,
        message: 'Payment verified successfully',
        data: {
          transactionId: paymentIntent.id,
          paymentStatus: 'paid',
          amount: booking.totalAmount,
          currency: 'bdt',
        },
      });
    } catch (error) {
      console.error('Verify payment error:', error);

      res.status(500).json({
        success: false,
        message: 'Failed to verify payment',
      });
    }
  },
);

export default paymentRoutes;
