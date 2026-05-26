import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { ApolloServerPluginDrainHttpServer } from '@apollo/server/plugin/drainHttpServer';
import { buildSubgraphSchema } from '@apollo/subgraph';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { useServer } from 'graphql-ws/use/ws';
import { Redis } from 'ioredis';
import { RedisPubSub } from 'graphql-redis-subscriptions';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { gql } from 'graphql-tag';
import { createResolvers } from './resolvers.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const typeDefs = gql(readFileSync(join(__dirname, 'schema.graphql'), 'utf-8'));

const PORT = parseInt(process.env.PORT || '4001', 10);
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

async function main() {
  // Create Redis client for queries/mutations
  const redis = new Redis(REDIS_URL);

  // Create Redis PubSub for subscriptions (needs separate connections)
  const pubsub = new RedisPubSub({
    publisher: new Redis(REDIS_URL),
    subscriber: new Redis(REDIS_URL),
  });

  const resolvers = createResolvers({ pubsub });

  // Build federated subgraph schema
  const schema = buildSubgraphSchema([{ typeDefs, resolvers }]);

  // Create Express app and HTTP server
  const app = express();
  const httpServer = createServer(app);

  // Create WebSocket server for subscriptions
  const wsServer = new WebSocketServer({
    server: httpServer,
    path: '/graphql',
  });

  // Set up graphql-ws for WebSocket subscriptions
  const serverCleanup = useServer(
    {
      schema,
      context: () => ({ redis, pubsub }),
      onConnect: () => {
        console.log('[subgraph] WebSocket client connected');
      },
      onDisconnect: () => {
        console.log('[subgraph] WebSocket client disconnected');
      },
      onSubscribe: (_ctx, _id, payload) => {
        const roomId = payload.variables?.roomId;
        console.log('[subgraph] Subscription started:', payload.operationName || 'anonymous');
        if (roomId) {
          redis.publish('mystery-user:activate', String(roomId));
        }
      },
      onComplete: (_ctx, _id, payload) => {
        const roomId = payload.variables?.roomId;
        console.log('[subgraph] Subscription completed');
        if (roomId) {
          redis.publish('mystery-user:deactivate', String(roomId));
        }
      },
    },
    wsServer
  );

  // Create Apollo Server with graceful shutdown plugins
  const server = new ApolloServer({
    schema,
    plugins: [
      // Graceful shutdown for HTTP server
      ApolloServerPluginDrainHttpServer({ httpServer }),
      // Graceful shutdown for WebSocket server
      {
        async serverWillStart() {
          return {
            async drainServer() {
              await serverCleanup.dispose();
            },
          };
        },
      },
    ],
  });

  await server.start();

  app.use(cors());
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/graphql', expressMiddleware(server));

  const shutdown = async () => {
    console.log('\nShutting down...');
    await pubsub.close();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  httpServer.listen(PORT, () => {
    console.log(`Subgraph running at http://localhost:${PORT}/graphql`);
    console.log(`WebSocket subscriptions at ws://localhost:${PORT}/graphql`);
  });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
