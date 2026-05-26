import type { Redis } from 'ioredis';
import type Database from 'better-sqlite3';
import type { ChatMessage } from './types.js';

interface ResolverDependencies {
  redis: Redis;
  database: Database.Database;
}

/**
 * Create resolvers with injected dependencies.
 *
 * Note: Subscription resolvers are NOT called by Apollo Server over HTTP.
 * Subscription registration is handled in index.ts when we detect a subscription request.
 */
export function createResolvers({ redis, database }: ResolverDependencies) {
  // Prepare the insert statement for event persistence
  const insertEvent = database.prepare(`
    INSERT INTO events (id, room_id, content, author, timestamp)
    VALUES (?, ?, ?, ?, ?)
  `);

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

        const message: ChatMessage & { cursor: string } = {
          id: crypto.randomUUID(),
          cursor: '', // Will be set by SQLite
          roomId,
          content,
          author,
          timestamp: new Date().toISOString(),
        };

        // Persist to SQLite first - this assigns the cursor
        const result = insertEvent.run(
          message.id,
          message.roomId,
          message.content,
          message.author,
          message.timestamp
        );
        message.cursor = String(result.lastInsertRowid);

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
