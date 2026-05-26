import type { Redis } from 'ioredis';
import type { CallbackMessage, ChatMessage, SubscriptionEntry } from './types.js';
import { EventStore } from './EventStore.js';

const MAX_FAILURES = 3;
const REDIS_KEY_PREFIX = 'subscription:';
const REDIS_TTL_SECONDS = 3600; // 1 hour
const MAX_QUEUE_DEPTH = 1000; // Max events to buffer per subscription

/**
 * Manages the full subscription lifecycle using the HTTP callback protocol.
 *
 * Responsibilities:
 * - Send initial 'check' to verify callback URL
 * - Send periodic heartbeats to keep subscription alive
 * - Listen for events on Redis Pub/Sub and deliver via 'next' messages
 * - Send 'complete' when subscription ends
 * - Persist subscription state to Redis for recovery after restart
 */
export class SubscriptionBroker {
  private subscriptions = new Map<string, SubscriptionEntry>();
  private redis: Redis;
  private redisSub: Redis;
  private heartbeatIntervalMs: number;
  private eventStore: EventStore;

  constructor(redis: Redis, eventStore: EventStore, heartbeatIntervalMs: number = 5000) {
    this.redis = redis;
    this.redisSub = redis.duplicate();
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.eventStore = eventStore;
  }

  /**
   * Register a new subscription.
   * Sends initial 'check', sets up heartbeats, and subscribes to room events.
   * If `after` is provided, backfills missed events before starting real-time delivery.
   */
  async register(
    subscriptionId: string,
    callbackUrl: string,
    verifier: string,
    roomId: string,
    after?: string
  ): Promise<void> {
    // Remove existing if already registered (allows re-registration)
    if (this.subscriptions.has(subscriptionId)) {
      await this.unregister(subscriptionId, { notify: false });
    }

    // Send initial 'check' to verify callback URL works
    const isCheckSuccessful = await this.sendCallback(callbackUrl, {
      kind: 'subscription',
      action: 'check',
      id: subscriptionId,
      verifier,
    });

    if (!isCheckSuccessful) {
      throw new Error(`Initial check failed for subscription ${subscriptionId}`);
    }

    // If cursor provided, backfill missed events
    if (after) {
      const missedEvents = this.eventStore.getEventsAfter(roomId, after);
      console.log(`[broker] Backfilling ${missedEvents.length} events for subscription ${subscriptionId}`);

      for (const event of missedEvents) {
        const isSuccessful = await this.sendCallback(callbackUrl, {
          kind: 'subscription',
          action: 'next',
          id: subscriptionId,
          verifier,
          payload: {
            data: {
              messageReceived: event,
            },
          },
        });

        if (!isSuccessful) {
          throw new Error(`Backfill failed for subscription ${subscriptionId}`);
        }
      }
    }

    const entry: SubscriptionEntry = {
      subscriptionId,
      callbackUrl,
      verifier,
      roomId,
      failureCount: 0,
      heartbeatTimer: null,
      eventQueue: [],
      isDelivering: false,
    };

    this.subscriptions.set(subscriptionId, entry);
    this.startHeartbeat(entry);
    await this.persistToRedis(entry);

    // Notify mystery-user that room is active
    await this.redis.publish('mystery-user:activate', roomId);

    console.log(`[broker] Registered subscription ${subscriptionId} for room ${roomId}`);
  }

  /**
   * Unregister a subscription and clean up resources.
   *
   * @param notify - If true, sends 'complete' message to router. Set to false when
   *                 the router already knows (e.g., it returned 4xx/5xx).
   * @param errors - Optional errors to include in the 'complete' message.
   */
  async unregister(
    subscriptionId: string,
    options: { notify: boolean; errors?: Array<{ message: string }> } = { notify: true }
  ): Promise<void> {
    const entry = this.subscriptions.get(subscriptionId);
    if (!entry) return;

    // Stop heartbeat timer
    this.stopHeartbeat(entry);

    // Send 'complete' to router if requested
    if (options.notify) {
      await this.sendCallback(entry.callbackUrl, {
        kind: 'subscription',
        action: 'complete',
        id: subscriptionId,
        verifier: entry.verifier,
        ...(options.errors && { errors: options.errors }),
      });
    }

    this.subscriptions.delete(subscriptionId);
    await this.removeFromRedis(subscriptionId);

    // Deactivate mystery-user if room has no more subscriptions
    const hasRoomSubscriptions = [...this.subscriptions.values()]
      .some(subscription => subscription.roomId === entry.roomId);
    if (!hasRoomSubscriptions) {
      await this.redis.publish('mystery-user:deactivate', entry.roomId);
    }

    console.log(`[broker] Unregistered subscription ${subscriptionId}`);
  }

  /**
   * Load existing subscriptions from Redis on startup.
   */
  async loadFromRedis(): Promise<void> {
    const keys = await this.redis.keys(`${REDIS_KEY_PREFIX}*`);

    for (const key of keys) {
      const data = await this.redis.get(key);
      if (!data) continue;

      const stored = JSON.parse(data) as SubscriptionEntry;
      const entry: SubscriptionEntry = {
        ...stored,
        heartbeatTimer: null,
        eventQueue: [],
        isDelivering: false,
      };

      this.subscriptions.set(entry.subscriptionId, entry);
      this.startHeartbeat(entry);
    }

    console.log(`[broker] Loaded ${this.subscriptions.size} subscriptions from Redis`);
  }

  /**
   * Get status for monitoring.
   */
  getStatus(): { count: number; subscriptions: Array<{ id: string; roomId: string; failureCount: number; queueDepth: number }> } {
    return {
      count: this.subscriptions.size,
      subscriptions: [...this.subscriptions.values()].map(subscription => ({
        id: subscription.subscriptionId,
        roomId: subscription.roomId,
        failureCount: subscription.failureCount,
        queueDepth: subscription.eventQueue?.length ?? 0,
      })),
    };
  }

  /**
   * Start listening for messages on Redis Pub/Sub.
   */
  async startListening(): Promise<void> {
    await this.redisSub.psubscribe('room:*:messages');

    this.redisSub.on('pmessage', async (_pattern: string, channel: string, messageJson: string) => {
      const match = channel.match(/^room:(.+):messages$/);
      if (!match) return;

      const roomId = match[1];
      const message = JSON.parse(messageJson) as ChatMessage;
      console.log(`[broker] Received message for room ${roomId}:`, message.id);

      // Deliver to all subscriptions for this room
      await this.deliverToRoom(roomId, message);
    });

    console.log('[broker] Listening for room messages');
  }

  /**
   * Graceful shutdown - stop timers and clean up Redis connections.
   */
  async shutdown(): Promise<void> {
    for (const entry of this.subscriptions.values()) {
      this.stopHeartbeat(entry);
    }
    this.subscriptions.clear();

    await this.redisSub.punsubscribe();
    await this.redisSub.quit();

    this.eventStore.close();

    console.log('[broker] Shutdown complete');
  }

  // --- Private methods ---

  /**
   * Send a callback message to the router.
   * Returns true if successful (2xx), false otherwise.
   */
  private async sendCallback(callbackUrl: string, message: CallbackMessage): Promise<boolean> {
    try {
      const response = await fetch(callbackUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'subscription-protocol': 'callback/1.0',
        },
        body: JSON.stringify(message),
      });

      const isSuccessful = response.status >= 200 && response.status < 300;
      if (isSuccessful) {
        return true;
      }

      console.error(`[broker] Callback failed for ${message.id}: ${response.status}`);
      return false;
    } catch (error) {
      console.error(`[broker] Callback error for ${message.id}:`, error);
      return false;
    }
  }

  private startHeartbeat(entry: SubscriptionEntry): void {
    entry.heartbeatTimer = setInterval(async () => {
      const isSuccessful = await this.sendCallback(entry.callbackUrl, {
        kind: 'subscription',
        action: 'check',
        id: entry.subscriptionId,
        verifier: entry.verifier,
      });

      if (isSuccessful) {
        entry.failureCount = 0;
        await this.persistToRedis(entry);
      } else {
        await this.handleHeartbeatFailure(entry);
      }
    }, this.heartbeatIntervalMs);
  }

  private stopHeartbeat(entry: SubscriptionEntry): void {
    if (entry.heartbeatTimer) {
      clearInterval(entry.heartbeatTimer);
      entry.heartbeatTimer = null;
    }
  }

  private async handleHeartbeatFailure(entry: SubscriptionEntry): Promise<void> {
    entry.failureCount++;
    await this.persistToRedis(entry);

    console.warn(`[broker] Heartbeat failed (${entry.failureCount}/${MAX_FAILURES}): ${entry.subscriptionId}`);

    if (entry.failureCount >= MAX_FAILURES) {
      console.log(`[broker] Max failures reached, removing subscription ${entry.subscriptionId}`);
      await this.unregister(entry.subscriptionId, { notify: false });
    }
  }

  /**
   * Queue an event for delivery to all subscriptions in a room.
   * Events are already persisted by the publisher (mutation/mystery-user).
   */
  private deliverToRoom(roomId: string, message: ChatMessage): void {
    const roomSubscriptions = [...this.subscriptions.values()]
      .filter(subscription => subscription.roomId === roomId);

    for (const entry of roomSubscriptions) {
      this.queueEvent(entry, message);
    }
  }

  /**
   * Add an event to a subscription's queue and start processing if not already running.
   * Implements backpressure by dropping oldest events when queue is full.
   */
  private queueEvent(entry: SubscriptionEntry, message: ChatMessage): void {
    if (!entry.eventQueue) {
      entry.eventQueue = [];
    }

    entry.eventQueue.push(message);

    // Backpressure: drop oldest events if queue exceeds max depth
    if (entry.eventQueue.length > MAX_QUEUE_DEPTH) {
      const dropped = entry.eventQueue.shift();
      console.warn(`[broker] Queue full for ${entry.subscriptionId}, dropped oldest event: ${dropped?.id}`);
    }

    // Start processing if not already running
    this.processQueue(entry);
  }

  /**
   * Process events in the queue sequentially.
   * Waits for each delivery to complete before sending the next.
   */
  private async processQueue(entry: SubscriptionEntry): Promise<void> {
    // Don't start if already processing
    if (entry.isDelivering) {
      return;
    }

    entry.isDelivering = true;

    while (entry.eventQueue && entry.eventQueue.length > 0) {
      const message = entry.eventQueue[0];

      const isSuccessful = await this.sendCallback(entry.callbackUrl, {
        kind: 'subscription',
        action: 'next',
        id: entry.subscriptionId,
        verifier: entry.verifier,
        payload: {
          data: {
            messageReceived: message,
          },
        },
      });

      if (isSuccessful) {
        // Remove delivered message from queue
        entry.eventQueue.shift();
      } else {
        // Router rejected - clean up without notifying
        entry.isDelivering = false;
        await this.unregister(entry.subscriptionId, { notify: false });
        return;
      }
    }

    entry.isDelivering = false;
  }

  private async persistToRedis(entry: SubscriptionEntry): Promise<void> {
    // Exclude runtime-only fields from persistence
    const { heartbeatTimer, eventQueue, isDelivering, ...storable } = entry;
    await this.redis.setex(
      `${REDIS_KEY_PREFIX}${entry.subscriptionId}`,
      REDIS_TTL_SECONDS,
      JSON.stringify(storable)
    );
  }

  private async removeFromRedis(subscriptionId: string): Promise<void> {
    await this.redis.del(`${REDIS_KEY_PREFIX}${subscriptionId}`);
  }
}
