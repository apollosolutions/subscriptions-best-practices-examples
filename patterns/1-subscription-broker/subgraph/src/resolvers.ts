import type { Redis } from 'ioredis';
import type { ChatMessage } from './types.js';

interface ResolverDependencies {
  redis: Redis;
}

/**
 * Create resolvers with injected dependencies.
 *
 * Note: Subscription resolvers are NOT called by Apollo Server over HTTP.
 * Subscription registration is handled in index.ts when we detect a subscription request.
 */
export function createResolvers({ redis }: ResolverDependencies) {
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

        // Publish to Redis - the broker will pick this up and deliver to subscribers
        await redis.publish(`room:${roomId}:messages`, JSON.stringify(message));
        console.log(`[subgraph] Published message to room ${roomId}:`, message.id);

        return message;
      },
    },

    // Note: Subscription resolvers are not called over HTTP POST.
    // Registration is handled in index.ts when we detect a subscription request.

    Message: {
      __resolveReference: (reference: { id: string }) => {
        return null;
      },
    },
  };
}
