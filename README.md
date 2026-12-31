# CaterPro Server – Backend API

## Live API

https://cater-pro-server-chi.vercel.app


CaterPro Server is the backend API for the CaterPro Catering Service Management
Platform. It manages authentication, users, catering packages, bookings, event
progress, payments, transactions, analytics, and AI assistant requests.

## Key Features

- Better Auth authentication with MongoDB adapter.
- Google OAuth and email/password authentication.
- JWT-based authentication and role-based authorization.
- Customer, Manager, and Admin access control.
- Catering package CRUD and server-side search, filtering, sorting, and
  pagination.
- Booking creation, management, and cancellation.
- Backend booking price calculation.
- Event status management.
- Stripe payment intent creation and verification.
- Stripe webhook payment event handling.
- Payment and transaction management.
- MongoDB aggregation-based dashboard analytics.
- Gemini-powered AI catering assistant.
- Protected API routes and input validation.

## Technologies Used

- Node.js
- Express.js 5
- TypeScript
- MongoDB
- Better Auth
- JOSE
- Stripe
- Google Gemini API
- CORS
- dotenv

## Installation and Setup

### Prerequisites

- Node.js
- npm
- MongoDB database
- Stripe account
- Google OAuth credentials
- Google Gemini API key

### 1. Clone the repository

```bash
git clone https://github.com/shakibhasanonly/CaterPro-server.git
cd CaterPro-server
```
