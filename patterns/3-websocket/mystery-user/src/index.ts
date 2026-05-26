import Redis from 'ioredis';
import { nanoid } from 'nanoid';
import { getNextResponse, resetConversation } from './responses.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const ROOM_ID = process.env.ROOM_ID || 'default';
const MIN_INTERVAL_MS = parseInt(process.env.MIN_INTERVAL_MS || '5000', 10);
const MAX_INTERVAL_MS = parseInt(process.env.MAX_INTERVAL_MS || '15000', 10);

// Flood mode settings
const FLOOD_MODE = process.env.FLOOD_MODE === 'true';
const FLOOD_MESSAGES_PER_SECOND = parseInt(process.env.FLOOD_MESSAGES_PER_SECOND || '100', 10);
const FLOOD_DURATION_SECONDS = parseInt(process.env.FLOOD_DURATION_SECONDS || '10', 10);

interface ChatMessage {
  id: string;
  roomId: string;
  content: string;
  author: string;
  timestamp: string;
}

const redis = new Redis(REDIS_URL);

// Track active rooms (rooms with subscribers)
const activeRooms = new Set<string>();

/**
 * Publish a message to Redis Pub/Sub for real-time delivery.
 */
async function publishMessage(roomId: string): Promise<void> {
  const message: ChatMessage = {
    id: nanoid(),
    roomId,
    content: getNextResponse(),
    author: 'MysteryUser',
    timestamp: new Date().toISOString(),
  };

  await redis.publish(`room:${roomId}:messages`, JSON.stringify(message));
  console.log(`[${roomId}] MysteryUser: ${message.content}`);
}

/**
 * Get random interval between min and max
 */
function getRandomInterval(): number {
  return Math.floor(Math.random() * (MAX_INTERVAL_MS - MIN_INTERVAL_MS)) + MIN_INTERVAL_MS;
}

/**
 * Schedule next message for a room
 */
function scheduleNextMessage(roomId: string): void {
  if (!activeRooms.has(roomId)) {
    return;
  }

  const interval = getRandomInterval();

  setTimeout(async () => {
    if (activeRooms.has(roomId)) {
      await publishMessage(roomId);
      scheduleNextMessage(roomId);
    }
  }, interval);
}

/**
 * Start sending messages to a room
 */
function activateRoom(roomId: string): void {
  if (activeRooms.has(roomId)) {
    return;
  }

  console.log(`Activating room: ${roomId}`);
  resetConversation();
  activeRooms.add(roomId);

  if (FLOOD_MODE) {
    // Flood mode: send many messages rapidly to test backpressure
    startFloodMode(roomId);
  } else {
    // Normal mode: send messages at random intervals
    setTimeout(() => publishMessage(roomId), 1000);
    scheduleNextMessage(roomId);
  }
}

/**
 * Stop sending messages to a room
 */
function deactivateRoom(roomId: string): void {
  console.log(`Deactivating room: ${roomId}`);
  activeRooms.delete(roomId);
}

/**
 * Flood mode: Send many messages rapidly to test backpressure handling.
 * Sends FLOOD_MESSAGES_PER_SECOND messages per second for FLOOD_DURATION_SECONDS.
 */
async function startFloodMode(roomId: string): Promise<void> {
  const totalMessages = FLOOD_MESSAGES_PER_SECOND * FLOOD_DURATION_SECONDS;
  const intervalMs = 1000 / FLOOD_MESSAGES_PER_SECOND;

  console.log(`[FLOOD MODE] Starting flood for room ${roomId}`);
  console.log(`[FLOOD MODE] Rate: ${FLOOD_MESSAGES_PER_SECOND} msgs/sec`);
  console.log(`[FLOOD MODE] Duration: ${FLOOD_DURATION_SECONDS} seconds`);
  console.log(`[FLOOD MODE] Total messages: ${totalMessages}`);

  let sent = 0;

  const floodInterval = setInterval(async () => {
    if (sent >= totalMessages || !activeRooms.has(roomId)) {
      clearInterval(floodInterval);
      console.log(`[FLOOD MODE] Complete! Sent ${sent} messages to room ${roomId}`);

      // Switch to normal mode after flood completes
      if (activeRooms.has(roomId)) {
        console.log(`[FLOOD MODE] Switching to normal mode for room ${roomId}`);
        scheduleNextMessage(roomId);
      }
      return;
    }

    await publishMessage(roomId);
    sent++;

    // Log progress once per second (every FLOOD_MESSAGES_PER_SECOND messages)
    if (sent % FLOOD_MESSAGES_PER_SECOND === 0) {
      console.log(`[FLOOD MODE] Progress: ${sent}/${totalMessages} messages sent`);
    }
  }, intervalMs);
}

/**
 * Listen for room activation/deactivation commands
 * Subgraphs publish to these channels when subscriptions start/stop
 */
async function listenForCommands(): Promise<void> {
  const subscriber = redis.duplicate();

  await subscriber.subscribe('mystery-user:activate', 'mystery-user:deactivate');

  subscriber.on('message', (channel, message) => {
    const roomId = message;

    if (channel === 'mystery-user:activate') {
      activateRoom(roomId);
    } else if (channel === 'mystery-user:deactivate') {
      deactivateRoom(roomId);
    }
  });

  console.log('Listening for room activation commands...');
}

/**
 * Main entry point
 */
async function main(): Promise<void> {
  console.log('Mystery User Service starting...');
  console.log(`Redis: ${REDIS_URL}`);

  if (FLOOD_MODE) {
    console.log(`Mode: FLOOD (${FLOOD_MESSAGES_PER_SECOND} msgs/sec for ${FLOOD_DURATION_SECONDS}s)`);
  } else {
    console.log(`Mode: Normal (${MIN_INTERVAL_MS}ms - ${MAX_INTERVAL_MS}ms interval)`);
  }

  // If ROOM_ID is set, auto-activate that room (for simple testing)
  if (ROOM_ID !== 'default') {
    console.log(`Auto-activating room: ${ROOM_ID}`);
    activateRoom(ROOM_ID);
  }

  // Listen for dynamic room activation
  await listenForCommands();

  console.log('Mystery User Service ready!');
  console.log('Rooms will activate when subscriptions start.');
}

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down Mystery User Service...');
  redis.quit();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\nShutting down Mystery User Service...');
  redis.quit();
  process.exit(0);
});

main().catch((err) => {
  console.error('Failed to start Mystery User Service:', err);
  process.exit(1);
});
