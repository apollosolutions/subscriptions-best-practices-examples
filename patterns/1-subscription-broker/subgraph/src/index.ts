import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { buildSubgraphSchema } from '@apollo/subgraph';
import express from 'express';
import cors from 'cors';
import { Redis } from 'ioredis';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { gql } from 'graphql-tag';
import { createResolvers } from './resolvers.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const typeDefs = gql(readFileSync(join(__dirname, 'schema.graphql'), 'utf-8'));

const PORT = parseInt(process.env.PORT || '4001', 10);
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const BROKER_URL = process.env.BROKER_URL || 'http://localhost:4002';

async function main() {
  const redis = new Redis(REDIS_URL);

  const resolvers = createResolvers({ redis });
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
      // Extract roomId from the GraphQL variables
      const roomId = req.body?.variables?.roomId;

      if (!roomId) {
        return res.status(400).json({ error: 'Missing roomId in subscription variables' });
      }

      console.log('[subgraph] Subscription request received:');
      console.log('  subscriptionId:', subscription.subscriptionId);
      console.log('  callbackUrl:', subscription.callbackUrl);
      console.log('  roomId:', roomId);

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
