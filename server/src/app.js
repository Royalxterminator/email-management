import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { config } from './lib/config.js';
import routes from './routes/index.js';
import { errorHandler, notFoundHandler, globalLimiter } from './middleware/common.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  if (!config.isTest) app.use(morgan('tiny')); // no bodies logged
  app.use('/api/v1', globalLimiter, routes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
