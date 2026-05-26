#!/bin/bash
set -e

echo "Installing Pattern 1: Subscription Broker dependencies..."

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Installing subgraph..."
(cd "$DIR/subgraph" && npm install)

echo "Installing subscription broker..."
(cd "$DIR/subscription-broker" && npm install)

echo "Installing mystery user..."
(cd "$DIR/mystery-user" && npm install)

echo "Installing frontend..."
(cd "$DIR/frontend" && npm install)

echo ""
echo "Done! Run ./start.sh to start the pattern."
