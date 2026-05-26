# Pattern 2: Guaranteed Delivery

A subscription pattern that guarantees message delivery using SQLite for event persistence and cursor-based resumption. When clients reconnect, they can resume from where they left off without missing messages.

> **Note:** This is example code intended to demonstrate the guaranteed delivery architecture. See [Production Considerations](#production-considerations) for what you should add before deploying to production.

## When to Use

- **Zero message loss is required** (financial transactions, audit logs, critical notifications)
- Clients may disconnect and need to catch up on missed events
- You need historical event access for debugging or compliance
- Event ordering must be preserved
- Moderate scale (hundreds to low thousands of concurrent subscriptions)

## Why Guaranteed Delivery?

Pattern 1 (Subscription Broker) uses an in-memory queue that drops events when:
- The queue overflows (backpressure)
- The broker restarts
- The client disconnects before delivery

Pattern 2 solves these problems by:
1. **Persisting all events to SQLite** before delivery
2. **Assigning cursors** (sequential IDs) to each event
3. **Tracking the last received cursor** on the client (via localStorage)
4. **Replaying missed events** when clients reconnect with an `after` cursor

## Architecture

```
┌────────┐  Multipart HTTP  ┌────────┐  HTTP Callbacks  ┌──────────┐
│ Client │ ◄──────────────► │ Router │ ◄───────────────► │ Subgraph │
└────────┘                  └────────┘                   └──────────┘
     │                           ▲                            │
     │                           │ Heartbeats + Events        │ Register
     │ localStorage              │                            ▼
     │ (cursor)             ┌─────────────────────┐     ┌─────────┐
     │                      │ Subscription Broker │ ◄───│  Redis  │
     │                      │  + SQLite Events    │     └─────────┘
     │                      └─────────────────────┘
     │                                │
     │                                ▼
     │                         ┌────────────┐
     │                         │   SQLite   │
     └─────────────────────────│ Event Store│
       (cursor sent on         └────────────┘
        reconnect)
```

**Flow:**
1. Client subscribes via multipart HTTP to router
2. Router forwards to subgraph with callback URL
3. Subgraph registers subscription with broker (optionally with `after` cursor)
4. Broker sends initial `check` to verify callback URL
5. **If `after` cursor provided**: Broker replays all events since that cursor
6. Broker stores subscription in Redis, starts heartbeat timer
7. Broker listens for events on Redis Pub/Sub
8. **When events occur**: Broker persists to SQLite, then POSTs to router
9. Router streams event to client via multipart response
10. **Client stores cursor in localStorage** for reconnection

## Cursor Storage on the Client

The client is responsible for tracking the last received cursor. On each message:

```typescript
// In your subscription handler (Apollo Client)
const { data } = useSubscription(MESSAGE_RECEIVED, {
  variables: { roomId, after: localStorage.getItem(`cursor:${roomId}`) },
  onData: ({ data }) => {
    const message = data.data.messageReceived;
    // Store cursor for reconnection
    localStorage.setItem(`cursor:${roomId}`, message.cursor);
  }
});
```

On reconnect (page refresh, network recovery), the client reads the cursor from localStorage and passes it as the `after` argument. The broker then replays all missed events.

## Quick Start

```bash
# Install dependencies
./setup.sh

# Start all services
./start.sh
```

## Services

| Service | Port | Description |
|---------|------|-------------|
| Router | 4000 | Apollo Router with callback mode |
| Subgraph | 4001 | GraphQL subgraph (thin registration proxy) |
| Broker | 4002 | Handles heartbeats, events, persistence, and backfill |

## Files

```
2-guaranteed-delivery/
├── router.yaml           # Router configuration
├── supergraph.graphql    # Federated schema
├── start.sh              # Starts all services
├── subgraph/
│   └── src/
│       ├── index.ts      # Express middleware intercepts subscriptions
│       ├── schema.graphql # GraphQL schema (with `after` argument)
│       ├── resolvers.ts  # Query/Mutation resolvers only
│       └── types.ts      # TypeScript types
└── subscription-broker/
    └── src/
        ├── index.ts              # Express API (with /events endpoint)
        ├── SubscriptionBroker.ts # Full subscription lifecycle + persistence
        ├── EventStore.ts         # SQLite event storage
        └── types.ts              # TypeScript types
```

**Key files to read first:**
| File | What you'll learn |
|------|-------------------|
| `subscription-broker/src/EventStore.ts` | How to persist events with cursors using SQLite |
| `subscription-broker/src/SubscriptionBroker.ts` | How to implement cursor-based backfill and guaranteed delivery |
| `subgraph/src/schema.graphql` | How to add the `after` argument for cursor resumption |

## How It Works

### Subscription Creation (with cursor)

1. Router receives subscription, generates callback URL + verifier
2. Router calls subgraph with callback info in `extensions.subscription`
3. Subgraph middleware intercepts request, forwards to broker with optional `after` cursor
4. Broker sends initial `check` to verify callback URL
5. **If `after` provided**: Broker queries SQLite for events after that cursor
6. Broker delivers backfill events in order, then starts normal delivery
7. Broker stores subscription in Redis, starts heartbeat timer

### Event Persistence

Every message follows this flow:
1. Message published to Redis Pub/Sub
2. Broker receives message
3. **Broker persists to SQLite** (assigns cursor ID)
4. Broker delivers to all room subscriptions
5. Client receives event and stores cursor in localStorage

### Cursor-Based Resumption

When a client reconnects (page refresh, network recovery):

1. Client reads last cursor from localStorage
2. Client subscribes with the `after` argument:
   ```graphql
   subscription {
     messageReceived(roomId: "room-123", after: "cursor-456") {
       id
       cursor
       content
       author
     }
   }
   ```
3. Broker queries SQLite: `SELECT * FROM events WHERE room_id = ? AND cursor > ? ORDER BY cursor`
4. Broker delivers all missed events in order
5. Broker resumes normal real-time delivery

### Heartbeat Flow

Same as Pattern 1:
1. Broker POSTs `{ action: "check" }` to callback URL every 5 seconds
2. Router responds with 2xx if client still connected
3. After 3 consecutive failures, subscription is removed

## Callback Protocol Messages

Same as Pattern 1, with cursor included in the payload:

**Next (event delivery with cursor):**
```json
{
  "kind": "subscription",
  "action": "next",
  "id": "subscription-id",
  "verifier": "token-from-router",
  "payload": {
    "data": {
      "messageReceived": {
        "id": "msg-123",
        "cursor": "cursor-789",
        "roomId": "room-456",
        "content": "Hello!",
        "author": "alice",
        "timestamp": "2024-01-15T10:30:00Z"
      }
    }
  }
}
```

## API Endpoints

### Broker API

| Endpoint | Method | Description |
|----------|--------|-------------|
| `POST /subscriptions` | POST | Register subscription (with optional `after` cursor) |
| `DELETE /subscriptions/:id` | DELETE | Unregister subscription |
| `GET /status` | GET | Subscription count and details |
| `GET /events?roomId=X&limit=N` | GET | Debug: view persisted events |
| `GET /health` | GET | Health check |

### Events Endpoint (Debug)

```bash
# View last 10 events for a room
curl "http://localhost:4002/events?roomId=room-123&limit=10"

# View all events (default limit 100)
curl "http://localhost:4002/events"
```

## Configuration

### Router (router.yaml)

```yaml
subscription:
  enabled: true
  mode:
    callback:
      public_url: http://localhost:4000
      listen: 0.0.0.0:4000
      path: /callback
      heartbeat_interval: 5s
```

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 4001 (subgraph), 4002 (broker) | Service port |
| `REDIS_URL` | redis://localhost:6379 | Redis connection |
| `BROKER_URL` | http://localhost:4002 | Broker URL (subgraph) |
| `HEARTBEAT_INTERVAL_MS` | 5000 | Heartbeat interval in ms |
| `SQLITE_PATH` | ./events.db | SQLite database path |
| `EVENT_RETENTION_HOURS` | 24 | How long to keep events |

## Testing Reconnection

1. Start services: `./start.sh`
2. Open browser, start subscription
3. Note the last received message cursor (check localStorage in DevTools)
4. Close the browser tab (simulates disconnect)
5. Wait for Mystery User to send more messages (it keeps posting even when you're disconnected)
6. Reopen the page - client reads cursor from localStorage and reconnects
7. Observe backfill of missed messages before new real-time messages

> **Note:** Unlike Pattern 1, the Mystery User service in Pattern 2 intentionally keeps posting messages even after all subscribers disconnect. This simulates a real-world scenario where messages continue flowing (other users chatting, system events) regardless of who's currently subscribed. This is essential for demonstrating guaranteed delivery and backfill.

## Scaling Considerations

This pattern works well when:
- Event rate < 500/second (SQLite write bottleneck)
- Storage requirements are reasonable (24h retention = manageable)
- Single broker instance is sufficient

**When to consider alternatives:**
- Very high event rates: Use Redis Streams instead of SQLite
- Multi-region: Use distributed event store (Kafka, Postgres)
- Longer retention: Add event archival to object storage

## Production Considerations

This example demonstrates the core guaranteed delivery pattern but omits several concerns:

| Concern | What to Add |
|---------|-------------|
| **Event retention** | Periodic cleanup of old events (cron job or TTL) |
| **Cursor validation** | Validate cursor format and bounds |
| **Backfill limits** | Cap the number of events replayed to prevent overwhelming clients |
| **Retry logic** | Add retries with exponential backoff on delivery failures |
| **SQLite WAL mode** | Enable WAL for better concurrent read/write performance |
| **Connection pooling** | Use better-sqlite3 for sync operations if latency matters |
| **Metrics** | Track event persistence latency, backfill count, storage size |
| **Graceful degradation** | Fall back to Pattern 1 behavior if SQLite fails |

## Comparison with Pattern 1

| Feature | Pattern 1 | Pattern 2 |
|---------|-----------|-----------|
| Message persistence | In-memory queue | SQLite |
| Survives restart | No | Yes |
| Cursor resumption | No | Yes (via localStorage) |
| Complexity | Lower | Higher |
| Latency | Lower | Slightly higher |
| Use case | Real-time dashboards | Critical notifications |
