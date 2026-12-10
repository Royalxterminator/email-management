import dotenv from 'dotenv';
dotenv.config({ path: '.env.test', override: true });
if (!process.env.DATABASE_URL?.includes('mailstock_test')) throw new Error('Tests must use the mailstock_test database');
process.env.NODE_ENV = 'test';
