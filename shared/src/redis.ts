import Redis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

/**
 * Create a Redis client
 * Each service should create its own client(s)
 */
export function createRedisClient(): Redis {
  const client = new Redis(REDIS_URL, {
    maxRetriesPerRequest: 3,
    retryStrategy(times) {
      const delay = Math.min(times * 100, 3000);
      console.log(`Redis connection retry #${times}, waiting ${delay}ms`);
      return delay;
    },
  });

  client.on('connect', () => {
    console.log('Redis connected');
  });

  client.on('error', (err) => {
    console.error('Redis error:', err.message);
  });

  return client;
}

/**
 * Key patterns for subscription state
 */
export const RedisKeys = {
  /** Subscription metadata: sub:{subscriptionId} */
  subscription: (id: string) => `sub:${id}`,

  /** All subscriptions for a room: room:{roomId}:subs */
  roomSubscriptions: (roomId: string) => `room:${roomId}:subs`,

  /** Pub/Sub channel for room messages: room:{roomId}:messages */
  roomChannel: (roomId: string) => `room:${roomId}:messages`,

  /** Redis Stream for room (guaranteed delivery): stream:room:{roomId} */
  roomStream: (roomId: string) => `stream:room:${roomId}`,

  /** Consumer group name for streams */
  consumerGroup: 'subscription-consumers',
};

/**
 * Subscription TTL in seconds (1 hour)
 * Subscriptions expire if not refreshed by heartbeats
 */
export const SUBSCRIPTION_TTL_SECONDS = 3600;
