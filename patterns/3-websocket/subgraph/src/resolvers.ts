import type { RedisPubSub } from 'graphql-redis-subscriptions';
import type { ChatMessage } from './types.js';

interface ResolverDependencies {
  pubsub: RedisPubSub;
}

/**
 * Create resolvers with injected dependencies.
 *
 * Unlike HTTP callback patterns, WebSocket subscriptions use real subscription
 * resolvers with async iterators.
 */
export function createResolvers({ pubsub }: ResolverDependencies) {
  return {
    Query: {
      messages: async (_: unknown, { roomId, limit }: { roomId: string; limit: number }) => {
        console.log('[subgraph] messages query called, roomId:', roomId);
        return [];
      },
    },

    Mutation: {
      sendMessage: async (
        _: unknown,
        { roomId, content, author }: { roomId: string; content: string; author: string }
      ) => {
        console.log('[subgraph] sendMessage mutation called:', { roomId, author });

        const message: ChatMessage = {
          id: crypto.randomUUID(),
          roomId,
          content,
          author,
          timestamp: new Date().toISOString(),
        };

        // Publish to Redis - subscribers will receive via pubsub.asyncIterator
        await pubsub.publish(`room:${roomId}:messages`, message);
        console.log(`[subgraph] Published message to room ${roomId}:`, message.id);

        return message;
      },
    },

    Subscription: {
      messageReceived: {
        subscribe: (_: unknown, { roomId }: { roomId: string }) => {
          console.log(`[subgraph] New subscription for room: ${roomId}`);

          // Return async iterator that listens to Redis channel
          // Redis subscription activation/deactivation is handled by graphql-ws hooks in index.ts
          return pubsub.asyncIterator(`room:${roomId}:messages`);
        },
        resolve: (payload: ChatMessage) => {
          // The payload from Redis is the message itself
          return payload;
        },
      },
    },

    Message: {
      __resolveReference: (reference: { id: string }) => {
        return null;
      },
    },
  };
}
