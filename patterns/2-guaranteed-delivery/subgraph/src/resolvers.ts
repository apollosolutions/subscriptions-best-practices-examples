import type { Redis } from 'ioredis';
import type { EventStore } from './EventStore.js';

interface ResolverDependencies {
  redis: Redis;
  eventStore: EventStore;
}

/**
 * Create resolvers with injected dependencies.
 *
 * Note: Subscription resolvers are NOT called by Apollo Server over HTTP.
 * Subscription registration is handled in index.ts when we detect a subscription request.
 */
export function createResolvers({ redis, eventStore }: ResolverDependencies) {
  return {
    Query: {
      messages: (_: unknown, { roomId, limit }: { roomId: string; limit: number }) => {
        return eventStore.getRecentMessages(roomId, limit);
      },
    },

    Mutation: {
      sendMessage: async (
        _: unknown,
        { roomId, content, author }: { roomId: string; content: string; author: string }
      ) => {
        const message = eventStore.insertMessage({
          id: crypto.randomUUID(),
          roomId,
          content,
          author,
          timestamp: new Date().toISOString(),
        });

        // Publish to Redis - the broker will pick this up and deliver to subscribers
        await redis.publish(`room:${roomId}:messages`, JSON.stringify(message));
        console.log(`[subgraph] Published message to room ${roomId}:`, message.id, 'cursor:', message.cursor);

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
