# Pattern 1: Subscription Broker

An HTTP callback subscription pattern using a dedicated broker service that handles heartbeats, event delivery, and backpressure.

> **Note:** This is example code intended to demonstrate the subscription broker architecture. See [Production Considerations](#production-considerations) for what you should add before deploying to production.

## When to Use

- Simple to moderate Pub/Sub systems (Redis, webhooks, message queues)
- Low to moderate scale (hundreds to low thousands of concurrent subscriptions)
- Message loss is acceptable (real-time dashboards, live updates)
- You want subscription logic separated from subgraph business logic

## Why a Separate Broker?

Apollo Server's HTTP callback plugin handles the entire subscription lifecycle internally with no hooks for customization. This means you can't:

- Delegate heartbeats to a separate service
- Implement custom delivery logic (retries, persistence, batching)
- Share subscription state across multiple subgraph instances

The broker pattern solves this by intercepting subscription requests *before* they reach Apollo Server. The subgraph becomes a thin proxy that forwards registrations to the broker, which then owns the full callback protocol.

## Architecture

```
┌────────┐  Multipart HTTP  ┌────────┐  HTTP Callbacks  ┌──────────┐
│ Client │ ◄──────────────► │ Router │ ◄───────────────► │ Subgraph │
└────────┘                  └────────┘                   └──────────┘
                                 ▲                            │
                                 │ Heartbeats + Events        │ Register
                                 │                            ▼
                            ┌─────────────────────┐     ┌─────────┐
                            │ Subscription Broker │ ◄───│  Redis  │
                            └─────────────────────┘     └─────────┘
```

**Flow:**
1. Client subscribes via multipart HTTP to router
2. Router forwards to subgraph with callback URL
3. Subgraph registers subscription with broker (thin proxy)
4. Broker stores subscription in Redis, starts heartbeats
5. Broker listens for events on Redis Pub/Sub
6. When events occur, broker POSTs to router's callback URL
7. Router streams event to client via multipart response

## Quick Start

```bash
# Install dependencies
./setup.sh

# Start all services
./start.sh

# Start with flood mode (to test backpressure)
./start.sh --flood
```

## Services

| Service | Port | Description |
|---------|------|-------------|
| Router | 4000 | Apollo Router with callback mode |
| Subgraph | 4001 | GraphQL subgraph (thin registration proxy) |
| Broker | 4002 | Handles heartbeats, events, and backpressure |

## Files

```
1-subscription-broker/
├── router.yaml           # Router configuration
├── supergraph.graphql    # Federated schema
├── start.sh              # Starts all services
├── subgraph/
│   └── src/
│       ├── index.ts      # Express middleware intercepts subscriptions
│       ├── schema.graphql # GraphQL schema
│       ├── resolvers.ts  # Query/Mutation resolvers only
│       └── types.ts      # TypeScript types
└── subscription-broker/
    └── src/
        ├── index.ts              # Express API
        ├── SubscriptionBroker.ts # Full subscription lifecycle
        └── types.ts              # TypeScript types
```

**Key files to read first:**
| File | What you'll learn |
|------|-------------------|
| `subscription-broker/src/SubscriptionBroker.ts` | How to implement the callback protocol: sending `check`/`next`/`complete` messages, managing heartbeats, handling failures |
| `subgraph/src/index.ts` | How to intercept subscription requests before Apollo Server and forward to an external service |
| `router.yaml` | How to configure Apollo Router for HTTP callback mode |

## How It Works

### Subscription Creation

1. Router receives subscription, generates callback URL + verifier
2. Router calls subgraph with callback info in `extensions.subscription`
3. Subgraph middleware intercepts request, forwards to broker
4. Broker sends initial `check` to verify callback URL
5. Broker stores subscription in Redis, starts heartbeat timer
6. Broker subscribes to Redis Pub/Sub for room events

### Event Delivery

1. Mystery User (or client mutation) publishes message to Redis Pub/Sub
2. Broker receives message, queues it for relevant subscriptions
3. Broker processes queue, POSTs events to router's callback URL
4. Router streams event to client

### Backpressure Handling

The broker queues events per subscription:
- Max queue depth: 1000 events
- When full: oldest events are dropped (best for real-time data)
- Events delivered sequentially, one at a time per subscription

### Heartbeat Flow

1. Broker POSTs `{ action: "check" }` to callback URL every 5 seconds
2. Router responds with 2xx if client still connected
3. If failure, broker increments failure count (persisted to Redis)
4. After 3 consecutive failures, subscription is removed

### Subscription Termination

Subscriptions end in one of these ways:

| Trigger | What Happens |
|---------|--------------|
| **Client disconnects** | Router returns 4xx on next callback → Broker removes subscription |
| **Router instance dies** | Callback URL becomes unreachable → Heartbeat failures → Broker removes subscription |
| **Supergraph schema update** | Router terminates active subscriptions → Returns 4xx → Broker removes subscription |
| **Heartbeat failures** | 3 consecutive failures → Broker removes subscription |
| **Explicit termination** | Broker sends `complete` message → Router closes client connection |

In all cases, the broker cleans up Redis state and stops the heartbeat timer.

## Callback Protocol Messages

The broker communicates with the router using these JSON payloads:

**Check (heartbeat):**
```json
{
  "kind": "subscription",
  "action": "check",
  "id": "subscription-id",
  "verifier": "token-from-router"
}
```

**Next (event delivery):**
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
        "roomId": "room-456",
        "content": "Hello!",
        "author": "alice",
        "timestamp": "2024-01-15T10:30:00Z"
      }
    }
  }
}
```

**Complete (termination):**
```json
{
  "kind": "subscription",
  "action": "complete",
  "id": "subscription-id",
  "verifier": "token-from-router"
}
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

## Testing Backpressure

Use flood mode to test how the broker handles high event throughput:

```bash
# Start with flood mode (100 msgs/sec for 10 seconds)
./start.sh --flood
```

Monitor queue depth while flood is running:
```bash
curl http://localhost:4002/status
```

## Scaling Considerations

This pattern works well when:
- Event rate < 1000/second per broker
- Concurrent subscriptions < 10,000 per broker
- Subgraph can focus on queries/mutations without subscription overhead

**When to upgrade to Pattern 2 (Guaranteed Delivery):**
- Zero message loss required
- Need historical event access
- Need cursor-based resumption after disconnection

## Production Considerations

This example demonstrates the core subscription broker pattern but omits several concerns you should address for production use:

| Concern | What to Add |
|---------|-------------|
| **Retry logic** | Add retries with exponential backoff on event delivery failures. Currently a single failure unregisters the subscription. |
| **4xx vs 5xx handling** | Distinguish between client-gone (4xx → stop immediately) and server-error (5xx → retry). |
| **Request timeouts** | Add timeouts on HTTP requests to the broker and callback URLs to prevent hanging. |
| **Input validation** | Validate `roomId` format to prevent injection into Redis key patterns. |
| **Redis SCAN** | Replace `KEYS` with `SCAN` in `loadFromRedis()` to avoid blocking Redis at scale. |
| **Structured logging** | Replace `console.log` with structured logging (e.g., pino, winston) for better observability. |
| **Metrics** | Add Prometheus metrics for subscription count, queue depth, delivery latency, failure rates. |
| **Rate limiting** | Add rate limiting on subscription registration to prevent abuse. |
| **Circuit breaker** | Add circuit breaker on callback URLs to handle sustained failures gracefully. |
| **Authentication** | Secure the broker API endpoints if exposed beyond localhost. |
| **Health checks** | Enhance `/health` to verify Redis connectivity and report degraded state. |
