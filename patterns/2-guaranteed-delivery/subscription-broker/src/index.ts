import express from 'express';
import Redis from 'ioredis';
import { SubscriptionBroker } from './SubscriptionBroker.js';
import { EventStore } from './EventStore.js';
import type { RegisterRequest } from './types.js';

const PORT = parseInt(process.env.PORT || '4002', 10);
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const HEARTBEAT_INTERVAL_MS = parseInt(process.env.HEARTBEAT_INTERVAL_MS || '5000', 10);

async function main() {
  const redis = new Redis(REDIS_URL);
  const eventStore = new EventStore(process.env.SQLITE_PATH || '../events.db');
  const broker = new SubscriptionBroker(redis, eventStore, HEARTBEAT_INTERVAL_MS);

  // Load existing subscriptions from Redis and start listening for events
  await broker.loadFromRedis();
  await broker.startListening();

  const app = express();
  app.use(express.json());

  // Register a subscription
  app.post('/subscriptions', async (req, res) => {
    const { subscriptionId, callbackUrl, verifier, roomId, after } = req.body as RegisterRequest;

    if (!subscriptionId || !callbackUrl || !verifier || !roomId) {
      return res.status(400).json({ error: 'Missing required fields: subscriptionId, callbackUrl, verifier, roomId' });
    }

    try {
      await broker.register(subscriptionId, callbackUrl, verifier, roomId, after);
      res.json({ status: 'registered' });
    } catch (error) {
      console.error('[broker] Registration failed:', error);
      res.status(500).json({ error: 'Registration failed' });
    }
  });

  // Unregister a subscription
  app.delete('/subscriptions/:subscriptionId', async (req, res) => {
    await broker.unregister(req.params.subscriptionId);
    res.json({ status: 'unregistered' });
  });

  // Status endpoint for monitoring
  app.get('/status', (_req, res) => {
    res.json(broker.getStatus());
  });

  // Events endpoint for debugging/inspection
  app.get('/events', (req, res) => {
    const roomId = req.query.roomId as string | undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 100;

    const events = eventStore.getRecentEvents(roomId, limit);
    res.json({ count: events.length, events });
  });

  // Health check
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Graceful shutdown
  const shutdown = async () => {
    console.log('\nShutting down...');
    await broker.shutdown();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  app.listen(PORT, () => {
    console.log(`Subscription broker running at http://localhost:${PORT}`);
    console.log(`Heartbeat interval: ${HEARTBEAT_INTERVAL_MS}ms`);
  });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
