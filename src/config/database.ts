import 'dotenv/config';
import { MongoClient, Db } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error('MONGODB_URI is missing from .env file');
}

// One shared MongoDB connection
export const mongoClient = new MongoClient(MONGODB_URI);

export const database: Db = mongoClient.db('caterpro');

// Connect to MongoDB
export async function connectDatabase(): Promise<Db> {
  await mongoClient.connect();

  console.log('MongoDB Connected Successfully!');

  return database;
}
