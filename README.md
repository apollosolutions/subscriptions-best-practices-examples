# GraphQL Subscription Best Practices Examples

Production-ready examples demonstrating GraphQL subscription patterns using the Apollo Router's HTTP callback protocol.

## Quick Start

### Prerequisites

- **Node.js** v20+
- **Redis** (`brew install redis` on macOS)
- **Apollo Router** ([download](https://www.apollographql.com/docs/router/quickstart))

### Setup

```bash
# Install all dependencies
./setup.sh

# Start Redis
redis-server &

# Pick a pattern and run it
cd patterns/1-separated-heartbeat
./start.sh
```

## Patterns

| Pattern | Use Case | Complexity |
|---------|----------|------------|
| [1. Separated Heartbeat](./patterns/1-separated-heartbeat/) | Simple PubSub, low-moderate scale | Low |
| [2. Subscription Broker](./patterns/2-subscription-broker/) | High scale, complex PubSub | Medium |
| [3. Guaranteed Delivery](./patterns/3-guaranteed-delivery/) | Zero message loss, cursor resumption | High |
| [4. WebSocket](./patterns/4-websocket/) | Best-effort (documented limitations) | Low |

Each pattern is **self-contained** with its own README, start script, and router configuration.

## What's Included

### Chat Demo

Each pattern implements a chat app. When you open the frontend, a room ID is auto-generated and a "Mystery User" starts sending messages every 5-15 seconds, demonstrating the subscription flow end-to-end.

### Frontend

React + Apollo Client demonstrating:
- HTTP multipart subscriptions
- Connection state tracking
- Automatic reconnection
- Cursor-based resumption (Pattern 3)

## Architecture

```
┌─────────┐  Multipart HTTP   ┌─────────┐   HTTP Callbacks    ┌──────────┐
│  Client │ ◄───────────────► │  Router │ ◄─────────────────► │ Subgraph │
└─────────┘    (always)       └─────────┘   (or WebSocket)    └──────────┘
```

Client ↔ Router is **always** multipart HTTP. The callback vs WebSocket choice only affects Router ↔ Subgraph.

## Two Heartbeat Mechanisms

| Heartbeat | Direction | Mode | Who sends it |
|-----------|-----------|------|--------------|
| Callback heartbeat | Subgraph → Router | HTTP Callback | Your code (Patterns 1-3) |
| WebSocket ping | Router ↔ Subgraph | WebSocket | Router (Pattern 4) |

## Project Structure

```
├── setup.sh                    # Install all dependencies
├── shared/                     # Utility code
├── mystery-user/               # Simulated chat partner
├── frontend/                   # React + Apollo Client
└── patterns/
    ├── 1-separated-heartbeat/
    ├── 2-subscription-broker/
    ├── 3-guaranteed-delivery/
    └── 4-websocket/
```

## Learn More

- [ARCHITECTURE.md](./ARCHITECTURE.md) - Detailed design
- [HTTP Callback Protocol Docs](https://www.apollographql.com/docs/router/executing-operations/subscription-callback-protocol)
