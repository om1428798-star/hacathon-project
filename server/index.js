import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { db, initDatabase } from './db.js';
import { connectMongo, syncAllToMongo, getMongoStatus } from './mongo.js';
import { verifySmtpConnection } from './mailer.js';
import { securityHeaders, errorHandler } from './middleware/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createOffersRouter } from './routes/offers.js';
import { createConsentRouter } from './routes/consent.js';
import { createGovernanceRouter } from './routes/governance.js';
import { createRecruitmentsRouter } from './routes/recruitments.js';

let syncTimeout = null;
function scheduleMongoSync() {
  if (!getMongoStatus().connected || syncTimeout) return;
  syncTimeout = setTimeout(() => {
    syncTimeout = null;
    syncAllToMongo(db);
  }, 2000);
  syncTimeout.unref?.();
}

/**
 * Builds and configures the Express application (shared by server startup and automated tests).
 */
export function createApp() {
  initDatabase();

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '5mb' }));

  // Debounced background sync to MongoDB Atlas only when connected
  app.use('/api', (req, res, next) => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
      res.on('finish', () => {
        if (res.statusCode < 400) scheduleMongoSync();
      });
    }
    next();
  });

  app.use('/api', createAuthRouter());
  app.use('/api', createOffersRouter());
  app.use('/api', createConsentRouter());
  app.use('/api', createGovernanceRouter());
  app.use('/api', createRecruitmentsRouter());

  // Serve built frontend in production when dist exists
  const distPath = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath, { maxAge: '1d' }));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const PORT = Number(process.env.PORT || 3001);
  const app = createApp();
  app.listen(PORT, async () => {
    console.log(`OfferTrust API running on http://localhost:${PORT}`);
    const smtp = await verifySmtpConnection();
    if (smtp.ok) {
      console.log(`Gmail SMTP ready (${smtp.sender}).`);
    } else {
      console.warn(`Gmail SMTP unavailable: ${smtp.reason}`);
    }
    const connected = await connectMongo();
    if (connected) {
      await syncAllToMongo(db);
      console.log('Initial dataset synced to MongoDB Atlas.');
    }
  });
}
