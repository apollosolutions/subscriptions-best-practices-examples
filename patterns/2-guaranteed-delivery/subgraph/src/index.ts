import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { buildSubgraphSchema } from '@apollo/subgraph';
import express from 'express';
import cors from 'cors';
import { Redis } from 'ioredis';
import Database from 'better-sqlite3';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { gql } from 'graphql-tag';
import { createResolvers } from './resolvers.js';
import { EventStore } from './EventStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const typeDefs = gql(readFileSync(join(__dirname, 'schema.graphql'), 'utf-8'));

const PORT = parseInt(process.env.PORT || '4001', 10);
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const BROKER_URL = process.env.BROKER_URL || 'http://localhost:4002';
const SQLITE_PATH = process.env.SQLITE_PATH || '../events.db';

async function main() {
  const redis = new Redis(REDIS_URL);

  // Initialize SQLite for event persistence (Guaranteed Delivery)
  const database = new Database(SQLITE_PATH);
  database.exec(`
    CREATE TABLE IF NOT EXISTS events (
      cursor INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      content TEXT NOT NULL,
      author TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_events_room_id ON events(room_id);
    CREATE INDEX IF NOT EXISTS idx_events_room_cursor ON events(room_id, cursor);
  `);
  console.log(`[subgraph] SQLite event store: ${SQLITE_PATH}`);

  const eventStore = new EventStore(database);
  const resolvers = createResolvers({ redis, eventStore });
  const schema = buildSubgraphSchema([{ typeDefs, resolvers }]);

  const server = new ApolloServer({ schema });
  await server.start();

  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Handle subscription requests before they hit Apollo Server
  // (Apollo Server doesn't execute subscription resolvers over HTTP)
  app.post('/graphql', async (req, res, next) => {
    const subscription = req.body?.extensions?.subscription;

    if (subscription) {
      // Extract roomId and after cursor from the GraphQL variables
      const roomId = req.body?.variables?.roomId;
      const after = req.body?.variables?.after;

      if (!roomId) {
        return res.status(400).json({ error: 'Missing roomId in subscription variables' });
      }

      console.log('[subgraph] Subscription request received:');
      console.log('  subscriptionId:', subscription.subscriptionId);
      console.log('  callbackUrl:', subscription.callbackUrl);
      console.log('  roomId:', roomId);
      console.log('  after:', after || '(none)');

      // Forward registration to the broker
      try {
        const brokerResponse = await fetch(`${BROKER_URL}/subscriptions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            subscriptionId: subscription.subscriptionId,
            callbackUrl: subscription.callbackUrl,
            verifier: subscription.verifier,
            roomId,
            after,
          }),
        });

        if (!brokerResponse.ok) {
          const error = await brokerResponse.text();
          console.error('[subgraph] Broker registration failed:', error);
          return res.status(500).json({ error: 'Failed to register subscription' });
        }

        console.log(`[subgraph] Registered subscription ${subscription.subscriptionId} with broker`);

        // Return null to indicate subscription was accepted
        // The broker will handle sending events via callbacks
        return res.json({ data: { messageReceived: null } });
      } catch (error) {
        console.error('[subgraph] Failed to contact broker:', error);
        return res.status(500).json({ error: 'Failed to contact subscription broker' });
      }
    }

    // Not a subscription request - pass to Apollo Server
    next();
  });

  app.use('/graphql', expressMiddleware(server));

  const shutdown = async () => {
    console.log('\nShutting down...');
    database.close();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  app.listen(PORT, () => {
    console.log(`Subgraph running at http://localhost:${PORT}/graphql`);
  });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
