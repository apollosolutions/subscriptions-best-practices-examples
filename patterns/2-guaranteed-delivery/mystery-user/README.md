# Mystery User Service

A simulated chat partner that sends messages to active rooms. Used for testing GraphQL subscriptions without needing a real user.

## How It Works

The service listens for room activation/deactivation commands via Redis Pub/Sub:
- `mystery-user:activate` - Start sending messages to a room
- `mystery-user:deactivate` - Stop sending messages to a room

When a room is activated, the service sends messages at random intervals (5-15 seconds by default).

## Usage

```bash
# Install dependencies
npm install

# Start the service
npm run dev
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `REDIS_URL` | `redis://localhost:6379` | Redis connection URL |
| `ROOM_ID` | `default` | Auto-activate this room on startup (for simple testing) |
| `MIN_INTERVAL_MS` | `5000` | Minimum time between messages (normal mode) |
| `MAX_INTERVAL_MS` | `15000` | Maximum time between messages (normal mode) |
| `FLOOD_MODE` | `false` | Enable flood mode for backpressure testing |
| `FLOOD_MESSAGES_PER_SECOND` | `100` | Messages per second in flood mode |
| `FLOOD_DURATION_SECONDS` | `10` | How long to flood before switching to normal mode |

## Flood Mode

Flood mode sends a burst of messages to test backpressure handling in the subscription broker. After the flood completes, it switches to normal mode.

```bash
# Send 100 messages/second for 10 seconds, then switch to normal mode
FLOOD_MODE=true npm run dev

# Customize flood settings
FLOOD_MODE=true FLOOD_MESSAGES_PER_SECOND=200 FLOOD_DURATION_SECONDS=5 npm run dev
```

To test backpressure:
1. Start all services with `./start.sh` in the pattern directory
2. Restart mystery-user with flood mode: `FLOOD_MODE=true npm run dev`
3. Connect a client to trigger room activation
4. Watch the broker logs for queue activity
5. Check queue depth at `http://localhost:4002/status`
