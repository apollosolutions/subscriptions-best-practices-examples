#!/bin/bash
set -e

echo "Installing dependencies for Pattern 3: WebSocket..."

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Installing subgraph dependencies..."
cd "$DIR/subgraph" && npm install

echo "Installing mystery-user dependencies..."
cd "$DIR/mystery-user" && npm install

echo "Installing frontend dependencies..."
cd "$DIR/frontend" && npm install

echo "Done! Run ./start.sh to start all services."
