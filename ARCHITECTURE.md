# Subscription Best Practices Examples - Architecture

## Executive Summary

This repository provides **four working examples** demonstrating GraphQL subscription patterns using the Apollo Router's HTTP callback protocol. Each example is self-contained, runs locally with Docker Compose, and uses a **chat messaging domain** with a simulated "mystery user" that automatically sends messages to demonstrate the subscription flow.

**Patterns Implemented:**
1. **Separated Heartbeat Pattern** - Simplest production-ready approach
2. **Subscription Broker Pattern** - Centralized subscription management
3. **Guaranteed Delivery Pattern** - Zero message loss with cursor-based resumption
4. **WebSocket Pattern** - Best-effort approach with documented limitations

**Shared Infrastructure:**
- Apollo Router (federated gateway)
- Redis (state management + Pub/Sub + Streams)
- SQLite (event store for guaranteed delivery)
- React + Apollo Client frontend

---

## Architecture Overview

```mermaid
graph TB
    subgraph "Frontend"
        FE[React + Apollo Client]
    end

    subgraph "Apollo Router"
        R[Router]
    end

    subgraph "Pattern Examples"
        P1[Separated Heartbeat<br/>Port 4001]
        P2[Subscription Broker<br/>Port 4002]
        P3[Guaranteed Delivery<br/>Port 4003]
        P4[WebSocket<br/>Port 4004]
    end

    subgraph "Infrastructure"
        Redis[(Redis<br/>State + Pub/Sub + Streams)]
        SQLite[(SQLite<br/>Event Store)]
    end

    subgraph "Simulation"
        MU[Mystery User Service<br/>Sends automated messages]
    end

    FE -->|Multipart HTTP| R
    R -->|HTTP Callbacks| P1
    R -->|HTTP Callbacks| P2
    R -->|HTTP Callbacks| P3
    R -->|WebSocket| P4

    P1 --> Redis
    P2 --> Redis
    P3 --> Redis
    P3 --> SQLite
    P4 --> Redis

    MU -->|Publishes events| Redis
```

> **Key Insight:** Client ↔ Router communication is **always multipart HTTP**. The pattern choice (callback vs WebSocket) only affects **Router ↔ Subgraph** communication.

---

## Project Structure

```
subscription-best-practice-examples/
├── README.md                          # Quick start guide
├── ARCHITECTURE.md                    # This document
├── docker-compose.yml                 # Runs all services
├── docker-compose.pattern-X.yml       # Run single pattern (override)
│
├── packages/
│   ├── shared/                        # Shared utilities
│   │   ├── src/
│   │   │   ├── redis.ts              # Redis client setup
│   │   │   ├── types.ts              # Shared TypeScript types
│   │   │   ├── callbacks.ts          # HTTP callback helpers
│   │   │   └── logging.ts            # Simple structured logging
│   │   └── package.json
│   │
│   └── mystery-user/                  # Simulated chat partner
│       ├── src/
│       │   ├── index.ts              # Publishes messages on interval
│       │   └── responses.ts          # Canned response templates
│       └── package.json
│
├── patterns/
│   ├── 1-separated-heartbeat/
│   │   ├── README.md                 # Pattern-specific docs
│   │   ├── subgraph/
│   │   │   ├── src/
│   │   │   │   ├── index.ts          # Express + Apollo Server
│   │   │   │   ├── schema.ts         # GraphQL schema
│   │   │   │   ├── resolvers.ts      # Subscription resolvers
│   │   │   │   └── subscriptions.ts  # Subscription state management
│   │   │   ├── package.json
│   │   │   └── Dockerfile
│   │   ├── heartbeat-service/
│   │   │   ├── src/
│   │   │   │   ├── index.ts          # Heartbeat management
│   │   │   │   └── timer.ts          # Timer wheel implementation
│   │   │   ├── package.json
│   │   │   └── Dockerfile
│   │   └── router.yaml               # Router config for this pattern
│   │
│   ├── 2-subscription-broker/
│   │   ├── README.md
│   │   ├── subgraph/                 # Thin subgraph (delegates to broker)
│   │   │   └── ...
│   │   ├── broker/                   # Centralized subscription manager
│   │   │   ├── src/
│   │   │   │   ├── index.ts
│   │   │   │   ├── api.ts            # POST/DELETE /subscriptions
│   │   │   │   ├── heartbeats.ts     # Heartbeat management
│   │   │   │   ├── events.ts         # Redis Pub/Sub consumer
│   │   │   │   └── queues.ts         # Per-subscription event queues
│   │   │   └── ...
│   │   └── router.yaml
│   │
│   ├── 3-guaranteed-delivery/
│   │   ├── README.md
│   │   ├── subgraph/
│   │   │   ├── src/
│   │   │   │   ├── index.ts
│   │   │   │   ├── schema.ts
│   │   │   │   ├── resolvers.ts
│   │   │   │   ├── event-store.ts    # SQLite operations
│   │   │   │   ├── backfill.ts       # Historical event delivery
│   │   │   │   └── consumer.ts       # Redis Streams consumer with ACK
│   │   │   └── ...
│   │   ├── heartbeat-service/
│   │   │   └── ...
│   │   └── router.yaml
│   │
│   └── 4-websocket/
│       ├── README.md                 # Includes limitations section
│       ├── subgraph/
│       │   ├── src/
│       │   │   ├── index.ts          # WebSocket server setup
│       │   │   ├── schema.ts
│       │   │   └── resolvers.ts
│       │   └── ...
│       └── router.yaml
│
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── components/
│   │   │   ├── Chat.tsx              # Main chat interface
│   │   │   ├── MessageList.tsx       # Displays messages
│   │   │   ├── ConnectionStatus.tsx  # Shows connection state
│   │   │   ├── PatternSelector.tsx   # Switch between patterns
│   │   │   └── SubscriptionDebug.tsx # Shows subscription metadata
│   │   ├── hooks/
│   │   │   ├── useSubscription.ts    # Apollo subscription with retry
│   │   │   └── useConnectionState.ts # Track connection health
│   │   ├── apollo/
│   │   │   ├── client.ts             # Apollo Client setup
│   │   │   └── links.ts              # HTTP multipart link config
│   │   └── utils/
│   │       └── subscriptionId.ts     # Generate/persist subscription IDs
│   ├── package.json
│   └── Dockerfile
│
└── scripts/
    ├── simulate-failure.sh           # Kill services to test recovery
    └── load-test.sh                  # Simple load testing
```

---

## Component Descriptions

### Shared Package (`packages/shared`)

Utilities shared across all patterns:

```typescript
// redis.ts - Redis client with connection handling
export const redis = new Redis(process.env.REDIS_URL);
export const redisSub = redis.duplicate(); // For Pub/Sub subscriptions

// callbacks.ts - HTTP callback helpers
export async function sendCallback(
  callbackUrl: string,
  payload: SubscriptionPayload
): Promise<boolean>;

export async function sendHeartbeat(
  callbackUrl: string
): Promise<boolean>; // Returns true if 204 received

// types.ts - Shared types
export interface SubscriptionMetadata {
  subscriptionId: string;
  callbackUrl: string;
  query: string;
  variables: Record<string, unknown>;
  createdAt: number;
  lastDeliveredEvent?: string; // Cursor for resumption
}

export interface ChatMessage {
  id: string;
  roomId: string;
  content: string;
  author: string;
  timestamp: string;
}
```

### Mystery User Service (`packages/mystery-user`)

Simulates the other end of the chat conversation:

```typescript
// Publishes messages to Redis every 5-15 seconds
// Uses canned responses that feel like a real conversation
// Responds contextually to the room being subscribed to

const responses = [
  "Hey! How's it going?",
  "Did you see the game last night?",
  "I've been learning GraphQL subscriptions lately...",
  "This chat app is pretty cool!",
  // ... more variety
];

// Publishes to Redis Pub/Sub AND Redis Streams
// (So all patterns receive the same events)
async function publishMessage(roomId: string) {
  const message: ChatMessage = {
    id: nanoid(),
    roomId,
    content: responses[Math.floor(Math.random() * responses.length)],
    author: "MysteryUser",
    timestamp: new Date().toISOString(),
  };

  // Pub/Sub for patterns 1, 2, 4
  await redis.publish(`room:${roomId}:messages`, JSON.stringify(message));

  // Streams for pattern 3 (guaranteed delivery)
  await redis.xadd(`stream:room:${roomId}`, '*', 'message', JSON.stringify(message));
}
```

---

## Pattern Implementations

### Pattern 1: Separated Heartbeat

**Architecture:**
```mermaid
sequenceDiagram
    participant Client
    participant Router
    participant Subgraph
    participant HeartbeatSvc as Heartbeat Service
    participant Redis

    Client->>Router: subscription { messageReceived(roomId) }
    Router->>Subgraph: Create subscription (callback URL)
    Subgraph->>Redis: Store subscription metadata
    Subgraph->>HeartbeatSvc: POST /register {subscriptionId, callbackUrl}
    HeartbeatSvc-->>Subgraph: 200 OK
    Subgraph-->>Router: Subscription created

    loop Every 5 seconds
        HeartbeatSvc->>Router: POST callbackUrl (heartbeat)
        Router-->>HeartbeatSvc: 204 No Content
    end

    Note over Redis: Mystery User publishes message
    Redis->>Subgraph: Pub/Sub notification
    Subgraph->>Redis: Get subscription info
    Subgraph->>Router: POST callbackUrl (event)
    Router->>Client: Message data (multipart)
```

**Key Files:**
- `subgraph/src/resolvers.ts` - Registers subscription, stores in Redis
- `heartbeat-service/src/index.ts` - Timer wheel, sends heartbeats
- `subgraph/src/subscriptions.ts` - Redis Pub/Sub consumer, delivers events

**Router Config (`router.yaml`):**
```yaml
subscription:
  enabled: true
  mode:
    callback:
      public_url: http://router:4000/callback
      heartbeat_interval: 5s
      listen: 0.0.0.0:4000
      path: /callback

supergraph:
  introspection: true
  listen: 0.0.0.0:4000
```

---

### Pattern 2: Subscription Broker

**Architecture:**
```mermaid
sequenceDiagram
    participant Client
    participant Router
    participant Subgraph
    participant Broker
    participant Redis

    Client->>Router: subscription { messageReceived(roomId) }
    Router->>Subgraph: Create subscription
    Subgraph->>Broker: POST /subscriptions {callbackUrl, roomId}
    Broker->>Redis: Store subscription + subscribe to Pub/Sub
    Broker-->>Subgraph: 200 OK
    Subgraph-->>Router: Subscription created

    loop Broker handles heartbeats
        Broker->>Router: POST callbackUrl (heartbeat)
        Router-->>Broker: 204 No Content
    end

    Redis->>Broker: Pub/Sub message
    Broker->>Broker: Queue event
    Broker->>Router: POST callbackUrl (event)
    Router->>Client: Message data
```

**Key Difference from Pattern 1:**
- Subgraph is "thin" - just delegates to broker
- Broker owns all subscription lifecycle
- Broker handles both heartbeats AND event delivery
- Includes per-subscription event queue with backpressure

**Broker API:**
```typescript
// POST /subscriptions
interface CreateSubscription {
  subscriptionId: string;
  callbackUrl: string;
  roomId: string;
  heartbeatInterval?: number; // default 5000ms
}

// DELETE /subscriptions/:subscriptionId
```

---

### Pattern 3: Guaranteed Delivery

**Architecture:**
```mermaid
sequenceDiagram
    participant Client
    participant Router
    participant Subgraph
    participant SQLite as Event Store
    participant Redis
    participant Streams as Redis Streams

    Client->>Router: subscription { messageReceived(roomId, after: "cursor") }
    Router->>Subgraph: Create subscription with cursor

    Note over Subgraph,SQLite: Backfill Phase
    Subgraph->>SQLite: SELECT * WHERE id > cursor
    SQLite-->>Subgraph: [historical events]
    loop Backfill
        Subgraph->>Router: POST event
        Router->>Client: Historical message
    end

    Subgraph->>Redis: Store subscription metadata
    Subgraph->>Streams: XREADGROUP (consumer group)
    Subgraph-->>Router: Subscription active

    Note over Streams,Client: Live Events
    Streams->>Subgraph: New message (no auto-ack)
    Subgraph->>Redis: Check TTL (subscription alive?)
    Subgraph->>Router: POST event
    Router-->>Subgraph: 204 OK
    Subgraph->>Streams: XACK (message delivered)
    Subgraph->>SQLite: Store event for future backfill
```

**Key Differences:**
- Events stored in SQLite for historical access
- Redis Streams with manual ACK (no message loss)
- Cursor-based resumption (`after` parameter)
- Backfill phase before live events

**Schema (`schema.graphql`):**
```graphql
type Subscription {
  messageReceived(roomId: ID!, after: String): Message
}

type Message {
  id: ID!
  cursor: String!  # For resumption
  roomId: ID!
  content: String!
  author: String!
  timestamp: String!
}
```

**Event Store Schema:**
```sql
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cursor TEXT UNIQUE NOT NULL,
  room_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_events_room_cursor ON events(room_id, cursor);
```

---

### Pattern 4: WebSocket (Best-Effort)

> **Important:** Client ↔ Router is still **multipart HTTP**. Only Router ↔ Subgraph uses WebSocket in this pattern.

**Architecture:**
```mermaid
sequenceDiagram
    participant Client
    participant Router
    participant Subgraph
    participant Redis

    Client->>Router: Multipart HTTP subscription
    Router->>Subgraph: WebSocket connection

    Note over Router,Subgraph: Persistent TCP connection (Router↔Subgraph only)

    Redis->>Subgraph: Pub/Sub message
    Subgraph->>Router: GraphQL subscription payload (WebSocket)
    Router->>Client: Message data (Multipart HTTP)

    Note over Subgraph: Subgraph restarts!
    Subgraph--xRouter: WebSocket connection drops
    Router--xClient: Multipart stream closes
    Note over Client: Must reconnect & resubscribe
```

**Documented Limitations (in README):**
1. **No persistence** - Subscription state is the TCP connection itself (Router↔Subgraph)
2. **Restart = disconnect** - Subgraph/router restart forces client reconnection
3. **No resumption** - Cannot resume from last event (no cursor support)
4. **Resource intensive** - Each subscription holds open WebSocket connection between router and subgraph
5. **Load balancer complexity** - Router↔Subgraph WebSocket connections need sticky sessions

**When to use despite limitations:**
- Development/prototyping
- Low-stakes real-time updates (typing indicators)
- Infrastructure doesn't support HTTP callbacks

**Router Config:**
```yaml
subscription:
  enabled: true
  mode:
    passthrough:
      subgraphs:
        - chat

supergraph:
  introspection: true
  listen: 0.0.0.0:4000
```

---

## Frontend Application

### Connection Flow with Retry

```mermaid
stateDiagram-v2
    [*] --> Disconnected
    Disconnected --> Connecting: User joins room
    Connecting --> Connected: Subscription established
    Connected --> Reconnecting: Connection lost
    Reconnecting --> Connected: Reconnected with same subscriptionId
    Reconnecting --> Disconnected: Max retries exceeded
    Connected --> Disconnected: User leaves room
```

### Key Components

**`useSubscription.ts`** - Subscription with automatic retry:
```typescript
function useChatSubscription(roomId: string) {
  // Generate or retrieve persistent subscription ID
  const subscriptionId = useSubscriptionId(roomId);

  // Track cursor for resumption (Pattern 3)
  const [lastCursor, setLastCursor] = useState<string | null>(
    localStorage.getItem(`cursor:${roomId}`)
  );

  const { data, error, loading } = useSubscription(MESSAGE_SUBSCRIPTION, {
    variables: {
      roomId,
      subscriptionId,
      after: lastCursor // For guaranteed delivery pattern
    },
    onData: ({ data }) => {
      // Update cursor on each message
      if (data?.messageReceived?.cursor) {
        setLastCursor(data.messageReceived.cursor);
        localStorage.setItem(`cursor:${roomId}`, data.messageReceived.cursor);
      }
    },
    // Apollo Client handles reconnection automatically
  });

  return { data, error, loading, subscriptionId };
}
```

**`ConnectionStatus.tsx`** - Visual indicator:
```tsx
function ConnectionStatus({ status }: { status: ConnectionState }) {
  return (
    <div className={`status ${status}`}>
      {status === 'connected' && '🟢 Connected'}
      {status === 'reconnecting' && '🟡 Reconnecting...'}
      {status === 'disconnected' && '🔴 Disconnected'}
    </div>
  );
}
```

**`SubscriptionDebug.tsx`** - Shows internal state:
```tsx
// Displays:
// - Current subscription ID
// - Callback URL (if available)
// - Last heartbeat timestamp
// - Last cursor position
// - Events received count
// Useful for understanding what's happening under the hood
```

---

## Answering Advanced Customer Questions

The examples directly address the feedback you shared:

### Q1: Recommended approach for distributed production environments?

**Answer demonstrated by examples:**
- Pattern 1 (Separated Heartbeat): Simplest distributed approach
- Pattern 2 (Broker): For high-scale distributed deployments
- Each pattern's README includes scaling considerations

**Key insight:** The examples show that Redis serves as the coordination layer. In distributed deployments, all router/subgraph instances share Redis state, enabling:
- Any subgraph instance to handle events
- Heartbeat service to survive subgraph restarts
- Subscription resumption across different instances

### Q2: Heartbeat configuration - multiple mechanisms?

**Answer demonstrated by examples:**

There are **TWO distinct heartbeat mechanisms**:

1. **Router → Subgraph heartbeat** (WebSocket mode only)
   - Configured in router.yaml under `subscription.mode.passthrough`
   - This is what customers disable but still see errors

2. **Subgraph/Broker → Router heartbeat** (HTTP callback mode)
   - YOUR code sends these to the router's callback URL
   - Interval determined by your implementation
   - Router expects heartbeats; lack of heartbeats = dead subscription

**The examples make this crystal clear** by showing:
- Patterns 1-3: Heartbeat service explicitly sending `POST` to callback URL
- Pattern 4: No heartbeat service (WebSocket handles it via TCP keepalive)
- Each router.yaml documents which config applies

### Q3: Scaling, reliability, and monitoring best practices?

**Answer demonstrated by examples:**
- Each pattern's README includes a "Scaling Considerations" section
- `packages/shared/logging.ts` shows what to log
- `scripts/simulate-failure.sh` demonstrates recovery scenarios
- Pattern 3 shows message persistence for reliability

### Q4: Advanced end-to-end configuration examples?

**This entire repo is the answer:**
- Complete router.yaml files for each pattern
- Working subgraph code
- Docker Compose for local testing
- Scripts for failure simulation

### Q5: Callback vs. Multipart vs. WebSocket - what are the protocols?

**Answer demonstrated by examples:**

There are **three protocols** involved, operating at different layers:

| Protocol | Layer | Direction | Used By |
|----------|-------|-----------|---------|
| **Multipart HTTP** | Client ↔ Router | Router streams TO client | **Always** used for client connections |
| **HTTP Callback** | Router ↔ Subgraph | Subgraph POSTs TO router | Patterns 1, 2, 3 (recommended) |
| **WebSocket** | Router ↔ Subgraph | Bidirectional | Pattern 4 (best-effort) |

**Critical clarification:** The "callback vs WebSocket" choice **only affects Router ↔ Subgraph communication**. Clients **always** connect to the router via multipart HTTP.

The frontend demonstrates **multipart HTTP** (Apollo Client's HTTP subscription link).
The subgraphs demonstrate either **HTTP callbacks** (Patterns 1-3) or **WebSocket** (Pattern 4).

---

## Implementation Plan

### Phase 1: Foundation
1. Set up monorepo structure with pnpm workspaces
2. Create shared package (Redis client, types, callback helpers)
3. Create mystery-user service
4. Set up Docker Compose base

### Phase 2: Pattern 1 - Separated Heartbeat
1. Implement subgraph with Redis Pub/Sub consumer
2. Implement heartbeat service with timer wheel
3. Write router.yaml
4. Write pattern-specific README

### Phase 3: Pattern 2 - Subscription Broker
1. Implement thin subgraph (delegates to broker)
2. Implement broker with API, heartbeats, event queues
3. Write router.yaml and README

### Phase 4: Pattern 3 - Guaranteed Delivery
1. Set up SQLite event store
2. Implement Redis Streams consumer with manual ACK
3. Implement backfill logic
4. Implement cursor-based resumption
5. Write router.yaml and README

### Phase 5: Pattern 4 - WebSocket
1. Implement WebSocket subgraph
2. Document limitations clearly
3. Write router.yaml and README

### Phase 6: Frontend
1. Set up React + Apollo Client
2. Implement chat UI with connection status
3. Implement retry/resumption logic
4. Add debug panel for subscription metadata

### Phase 7: Polish
1. Main README with quick start
2. Failure simulation scripts
3. Review all READMEs for clarity

---

## Quick Start (Preview)

```bash
# Clone the repo
git clone https://github.com/apollosolutions/subscriptions-best-practices-examples
cd subscriptions-best-practices-examples

# Start everything
docker-compose up

# Open the frontend
open http://localhost:3000

# Select a pattern and join a chat room
# Watch the mystery user send messages!
# Try killing services to see recovery in action
```

---

## Decision Records

### DR-001: Redis for all state management
**Decision:** Use Redis for subscription state, Pub/Sub, and Streams (instead of separate systems)
**Rationale:**
- Simplifies local setup (one dependency)
- Redis Streams provides durability for Pattern 3
- Realistic (many production systems use Redis)

### DR-002: SQLite for event store
**Decision:** Use SQLite instead of PostgreSQL
**Rationale:**
- Zero configuration
- Single file, easy to inspect
- Sufficient for demonstrating the pattern
- Users can substitute PostgreSQL in production

### DR-003: Single frontend for all patterns
**Decision:** One React app that can connect to any pattern
**Rationale:**
- Demonstrates that client code is mostly the same across patterns
- Pattern selection via environment/UI
- Reduces code duplication

### DR-004: Mystery User auto-messaging
**Decision:** Include automated message sender instead of requiring two browser windows
**Rationale:**
- Self-contained demo
- Immediately shows subscriptions working
- More engaging user experience
