# Pattern 3: WebSocket Passthrough

This pattern demonstrates GraphQL subscriptions using Apollo Router's **WebSocket passthrough mode**. The router maintains a WebSocket connection to the subgraph, which handles subscriptions using the standard `graphql-ws` library.

## Architecture

```
┌──────────┐     multipart HTTP      ┌──────────┐      WebSocket       ┌──────────┐
│  Client  │ ◄─────────────────────► │  Router  │ ◄──────────────────► │ Subgraph │
└──────────┘                         └──────────┘                      └──────────┘
                                                                             │
                                                                             ▼
                                                                      ┌───────────┐
                                                                      │   Redis   │
                                                                      │  Pub/Sub  │
                                                                      └───────────┘
                                                                             ▲
                                                                             │
                                                                      ┌─────────────┐
                                                                      │ Mystery User│
                                                                      └─────────────┘
```

**Key points:**
- Client ↔ Router: Always multipart HTTP (router handles this)
- Router ↔ Subgraph: WebSocket using `graphql-ws` protocol
- Subgraph ↔ Redis: Pub/Sub for receiving events
- Mystery User → Redis: Publishes chat messages
- The subgraph uses real subscription resolvers with async iterators

## When to Use This Pattern

**Good for:**
- Simple setups where subgraph can hold WebSocket connections
- When you want to use standard GraphQL subscription libraries
- Development and smaller deployments

**Limitations:**
- WebSocket connections are stateful - harder to scale horizontally
- No built-in recovery if connection drops (client must resubscribe)
- One WebSocket per unique subscription (see deduplication below)

**Consider HTTP Callbacks (Patterns 1-2) when:**
- You need guaranteed delivery
- You need to survive server restarts
- You're running in serverless or highly scaled environments

## Subscription Deduplication

The router deduplicates **identical** subscriptions by default. If 1,000 clients subscribe with the exact same query and headers, the router opens only **one** WebSocket to the subgraph and fans out events to all clients.

However, subscriptions with different variables are **not** deduplicated. In our chat app, each client subscribes to a different room (`messageReceived(roomId: "abc123")`), so each gets its own WebSocket connection.

This means: 1 million unique subscriptions = 1 million WebSocket connections to your subgraph.

### Deduplication Configuration

```yaml
subscription:
  enabled: true
  deduplication:
    enabled: true  # default: true
    # Headers to ignore when comparing subscriptions for deduplication.
    # Useful if you propagate headers like User-Agent that vary per client
    # but don't affect the subscription response.
    ignored_headers:
      - user-agent
      - x-request-id
```

## Prerequisites

### GraphOS Account

Subscriptions require a GraphOS account (Free tier or above). Set these environment variables before running:

```bash
export APOLLO_KEY="your-api-key"
export APOLLO_GRAPH_REF="your-graph@variant"
```

You can get these from [GraphOS Studio](https://studio.apollographql.com/).

### Other Requirements

- Node.js
- Redis (`brew install redis`)
- [Rover CLI](https://www.apollographql.com/docs/rover/getting-started)
- [Apollo Router](https://www.apollographql.com/docs/router/quickstart)

## Quick Start

```bash
# Install dependencies
./setup.sh

# Start all services
./start.sh

# Open the demo
open http://localhost:3000
```

## Services

| Service | Port | Description |
|---------|------|-------------|
| Frontend | 3000 | React demo app |
| Router | 4000 | Apollo Router (passthrough mode) |
| Subgraph | 4001 | GraphQL server with WebSocket subscriptions |
| Redis | 6379 | Pub/Sub message broker |
| Mystery User | - | Background service that publishes messages to Redis |

## How It Works

1. **Client subscribes** via multipart HTTP to the router
2. **Router connects** to subgraph via WebSocket (one per unique subscription)
3. **Subgraph subscription resolver** returns an async iterator from `graphql-redis-subscriptions`
4. **Mystery User** publishes messages to Redis Pub/Sub
5. **Redis** delivers messages to all subscribed subgraph instances
6. **Subgraph** pushes messages through the WebSocket to the router
7. **Router** forwards messages to client via multipart HTTP

## Key Files

- `router.yaml` - Router config with passthrough mode
- `subgraph/src/index.ts` - Express + Apollo Server + graphql-ws setup
- `subgraph/src/resolvers.ts` - Subscription resolver using `pubsub.asyncIterator()`
- `mystery-user/src/index.ts` - Publishes messages to Redis

## Router Configuration

```yaml
subscription:
  enabled: true
  mode:
    passthrough:
      all:
        path: /graphql
      subgraphs:
        chat:
          path: /graphql
          # protocol: graphql_ws (default, matches graphql-ws library)
```

## Dependencies

- `graphql-ws` - WebSocket server for GraphQL subscriptions
- `graphql-redis-subscriptions` - Redis-backed PubSub for async iterators
- `ws` - WebSocket implementation for Node.js

## Backfill with WebSockets

Backfill **is possible** with WebSocket subscriptions. The subscription resolver controls the async iterator, so you can yield historical messages before switching to live events:

```typescript
Subscription: {
  messageReceived: {
    subscribe: async function* (_, { roomId, after }) {
      // 1. Backfill: yield historical messages first
      if (after) {
        const missed = await db.getMessagesSince(roomId, after);
        for (const msg of missed) {
          yield { messageReceived: msg };
        }
      }

      // 2. Then yield live messages from Redis
      for await (const msg of pubsub.asyncIterator(`room:${roomId}:messages`)) {
        yield { messageReceived: msg };
      }
    }
  }
}
```

**Limitation:** Backfill is tied to the subscription lifecycle. It only happens when the subscription starts. If the WebSocket connection drops mid-subscription, the client must resubscribe with a new cursor to trigger backfill again.

With HTTP callbacks (Patterns 1-2), backfill can be handled by a separate broker service that manages cursors independently of the subscription connection.

## Comparison with HTTP Callbacks

| Feature | WebSocket (this pattern) | HTTP Callbacks (Patterns 1-2) |
|---------|-------------------------|------------------------------|
| Connection type | Stateful WebSocket | Stateless HTTP POST |
| Scalability | Harder (sticky sessions) | Easier (any instance) |
| Recovery | Client must resubscribe | Can resume with cursor |
| Backfill | Yes, on subscription start | Yes, managed by broker |
| Complexity | Lower | Higher |
| Library support | Excellent (`graphql-ws`) | Limited (mostly Apollo Server plugin) |
