import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error('MONGODB_URI is missing from .env file');
}

const client = new MongoClient(MONGODB_URI);

async function startServer() {
  try {
    await client.connect();

    console.log('MongoDB Connected Successfully!');

    const database = client.db('caterpro');

    app.get('/', (_req, res) => {
      res.status(200).json({
        success: true,
        message: 'CaterPro Server is Running!',
        database: database.databaseName,
      });
    });

    app.listen(PORT, () => {
      console.log(`CaterPro Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error('MongoDB Connection Failed:', error);
    process.exit(1);
  }
}

startServer();
