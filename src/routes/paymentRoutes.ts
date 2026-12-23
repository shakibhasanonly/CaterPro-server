import { Router, type Request, type Response } from 'express';
import { ObjectId, type Db } from 'mongodb';
import Stripe from 'stripe';
import { verifyToken, authorizeRoles } from '../middleware/authMiddleware.js';

const paymentRoutes = Router();

let database: Db;
let stripe: Stripe;

type TransactionStatus = 'pending' | 'paid' | 'failed' | 'refunded';

interface TransactionData {
  bookingId: string;
  paymentIntentId: string;
  transactionId: string | null;
  customerId: string;
  customerName: string;
  customerEmail: string;
  managerId: string;
  packageName: string;
  amount: number;
  currency: 'bdt';
  method: 'stripe';
  status: TransactionStatus;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function setPaymentDatabase(db: Db) {
  database = db;

  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;

  if (!stripeSecretKey) {
    throw new Error('STRIPE_SECRET_KEY is missing from server .env');
  }

  stripe = new Stripe(stripeSecretKey);
}

const customerAccess = [verifyToken, authorizeRoles('customer')];

// Save one transaction per Stripe PaymentIntent.
async function saveTransaction(
  booking: Record<string, any>,
  paymentIntent: Stripe.PaymentIntent,
  status: TransactionStatus,
) {
  const now = new Date();

  const transaction: Partial<TransactionData> = {
    bookingId: String(booking._id),
    paymentIntentId: paymentIntent.id,
    transactionId:
      status === 'paid' || status === 'refunded' ? paymentIntent.id : null,
    customerId: String(booking.customerId),
    customerName: String(booking.customerName ?? ''),
    customerEmail: String(booking.customerEmail ?? ''),
    managerId: String(booking.managerId ?? ''),
    packageName: String(booking.packageName ?? ''),
    amount: Number(booking.totalAmount),
    currency: 'bdt',
    method: 'stripe',
    status,
    paidAt:
      status === 'paid' || status === 'refunded'
        ? (booking.paidAt ?? now)
        : null,
    updatedAt: now,
  };

  await database.collection('transactions').updateOne(
    { paymentIntentId: paymentIntent.id },
    {
      $set: transaction,
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true },
  );
}

// Validate a PaymentIntent against its booking.
function validatePaymentIntent(
  paymentIntent: Stripe.PaymentIntent,
  booking: Record<string, any>,
) {
  const expectedAmount = Math.round(Number(booking.totalAmount) * 100);

  return (
    paymentIntent.amount === expectedAmount &&
    paymentIntent.currency === 'bdt' &&
    paymentIntent.metadata.bookingId === String(booking._id) &&
    paymentIntent.metadata.customerId === String(booking.customerId) &&
    paymentIntent.metadata.project === 'CaterPro'
  );
}

// STRIPE WEBHOOK HANDLER
// This handler must receive the raw request body from index.ts.
export async function stripeWebhookHandler(req: Request, res: Response) {
  const signature = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    res.status(500).json({
      success: false,
      message: 'Stripe webhook secret is not configured',
    });
    return;
  }

  if (typeof signature !== 'string' || !Buffer.isBuffer(req.body)) {
    res.status(400).json({
      success: false,
      message: 'Invalid Stripe webhook request',
    });
    return;
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
  } catch (error) {
    console.error('Stripe webhook signature error:', error);

    res.status(400).json({
      success: false,
      message: 'Invalid webhook signature',
    });
    return;
  }

  try {
    // PAYMENT SUCCEEDED
    if (event.type === 'payment_intent.succeeded') {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;

      const booking = await database.collection('bookings').findOne({
        _id: new ObjectId(paymentIntent.metadata.bookingId),
        customerId: paymentIntent.metadata.customerId,
        paymentIntentId: paymentIntent.id,
      });

      if (!booking || !validatePaymentIntent(paymentIntent, booking)) {
        res.status(400).json({
          success: false,
          message: 'Payment does not match a valid booking',
        });
        return;
      }

      if (
        booking.bookingStatus !== 'confirmed' ||
        booking.eventStatus !== 'completed'
      ) {
        res.status(400).json({
          success: false,
          message: 'Booking is not eligible for payment',
        });
        return;
      }

      const now = new Date();

      await database.collection('bookings').updateOne(
        {
          _id: booking._id,
          customerId: booking.customerId,
          paymentIntentId: paymentIntent.id,
          bookingStatus: 'confirmed',
          eventStatus: 'completed',
          paymentStatus: { $ne: 'refunded' },
        },
        {
          $set: {
            paymentStatus: 'paid',
            transactionId: paymentIntent.id,
            paidAt: booking.paidAt ?? now,
            updatedAt: now,
          },
        },
      );

      const latestBooking = await database.collection('bookings').findOne({
        _id: booking._id,
      });

      if (latestBooking) {
        await saveTransaction(latestBooking, paymentIntent, 'paid');
      }
    }

    // PAYMENT FAILED
    if (event.type === 'payment_intent.payment_failed') {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;

      const booking = await database.collection('bookings').findOne({
        _id: new ObjectId(paymentIntent.metadata.bookingId),
        customerId: paymentIntent.metadata.customerId,
        paymentIntentId: paymentIntent.id,
      });

      if (booking && validatePaymentIntent(paymentIntent, booking)) {
        await database.collection('bookings').updateOne(
          {
            _id: booking._id,
            paymentIntentId: paymentIntent.id,
            paymentStatus: 'pending',
          },
          {
            $set: {
              paymentStatus: 'failed',
              updatedAt: new Date(),
            },
          },
        );

        await saveTransaction(booking, paymentIntent, 'failed');
      }
    }

    // PAYMENT CANCELED
    if (event.type === 'payment_intent.canceled') {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;

      const booking = await database.collection('bookings').findOne({
        _id: new ObjectId(paymentIntent.metadata.bookingId),
        customerId: paymentIntent.metadata.customerId,
        paymentIntentId: paymentIntent.id,
      });

      if (booking && validatePaymentIntent(paymentIntent, booking)) {
        await database.collection('bookings').updateOne(
          {
            _id: booking._id,
            paymentIntentId: paymentIntent.id,
            paymentStatus: 'pending',
          },
          {
            $set: {
              paymentStatus: 'failed',
              updatedAt: new Date(),
            },
          },
        );

        await saveTransaction(booking, paymentIntent, 'failed');
      }
    }

    // FULL REFUND
    if (event.type === 'charge.refunded') {
      const charge = event.data.object as Stripe.Charge;

      if (charge.refunded && typeof charge.payment_intent === 'string') {
        const paymentIntent = await stripe.paymentIntents.retrieve(
          charge.payment_intent,
        );

        const booking = await database.collection('bookings').findOne({
          _id: new ObjectId(paymentIntent.metadata.bookingId),
          customerId: paymentIntent.metadata.customerId,
          paymentIntentId: paymentIntent.id,
        });

        if (booking && validatePaymentIntent(paymentIntent, booking)) {
          await database.collection('bookings').updateOne(
            {
              _id: booking._id,
              paymentIntentId: paymentIntent.id,
              paymentStatus: 'paid',
            },
            {
              $set: {
                paymentStatus: 'refunded',
                updatedAt: new Date(),
              },
            },
          );

          const latestBooking = await database
            .collection('bookings')
            .findOne({ _id: booking._id });

          if (latestBooking) {
            await saveTransaction(latestBooking, paymentIntent, 'refunded');
          }
        }
      }
    }

    res.status(200).json({
      received: true,
    });
  } catch (error) {
    console.error('Stripe webhook processing error:', error);

    res.status(500).json({
      success: false,
      message: 'Webhook processing failed',
    });
  }
}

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

      if (booking.paymentIntentId) {
        const existingIntent = await stripe.paymentIntents.retrieve(
          booking.paymentIntentId,
        );

        if (!validatePaymentIntent(existingIntent, booking)) {
          res.status(400).json({
            success: false,
            message: 'Existing payment information is invalid',
          });
          return;
        }

        if (existingIntent.status === 'succeeded') {
          const now = new Date();

          await database.collection('bookings').updateOne(
            {
              _id: booking._id,
              customerId: req.authUser!.id,
              paymentIntentId: existingIntent.id,
              bookingStatus: 'confirmed',
              eventStatus: 'completed',
              paymentStatus: { $ne: 'paid' },
            },
            {
              $set: {
                paymentStatus: 'paid',
                transactionId: existingIntent.id,
                paidAt: now,
                updatedAt: now,
              },
            },
          );

          const latestBooking = await database.collection('bookings').findOne({
            _id: booking._id,
          });

          if (latestBooking) {
            await saveTransaction(latestBooking, existingIntent, 'paid');
          }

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
          await saveTransaction(booking, existingIntent, 'pending');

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
          paymentStatus: { $in: ['unpaid', 'failed'] },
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

      const latestBooking = await database.collection('bookings').findOne({
        _id: booking._id,
      });

      if (latestBooking) {
        await saveTransaction(latestBooking, paymentIntent, 'pending');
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

      const validPayment =
        paymentIntent.status === 'succeeded' &&
        validatePaymentIntent(paymentIntent, booking);

      if (!validPayment) {
        res.status(400).json({
          success: false,
          message: 'Payment verification failed',
        });
        return;
      }

      if (
        booking.bookingStatus !== 'confirmed' ||
        booking.eventStatus !== 'completed'
      ) {
        res.status(400).json({
          success: false,
          message: 'Booking is not eligible for payment',
        });
        return;
      }

      const now = new Date();

      await database.collection('bookings').updateOne(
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
            paidAt: now,
            updatedAt: now,
          },
        },
      );

      const latestBooking = await database.collection('bookings').findOne({
        _id: new ObjectId(bookingId),
      });

      if (latestBooking) {
        await saveTransaction(latestBooking, paymentIntent, 'paid');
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
