#!/bin/bash
set -e

echo "================================================"
echo "Setting up GraphQL Subscription Examples"
echo "================================================"
echo ""

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

install_dir() {
  if [ -d "$1" ] && [ -f "$1/package.json" ]; then
    echo -e "${BLUE}Installing:${NC} $1"
    (cd "$1" && npm install --silent)
    echo -e "${GREEN}Done:${NC} $1"
  fi
}

# Shared utilities
echo "Installing shared utilities..."
install_dir "shared"

# Frontend
echo ""
echo "Installing frontend..."
install_dir "frontend"

# Pattern 1: Subscription Broker
echo ""
echo "Installing Pattern 1: Subscription Broker..."
install_dir "patterns/1-subscription-broker/subgraph"
install_dir "patterns/1-subscription-broker/subscription-broker"
install_dir "patterns/1-subscription-broker/mystery-user"

# Pattern 2: Guaranteed Delivery
echo ""
echo "Installing Pattern 2: Guaranteed Delivery..."
install_dir "patterns/2-guaranteed-delivery/subgraph"
install_dir "patterns/2-guaranteed-delivery/subscription-broker"
install_dir "patterns/2-guaranteed-delivery/mystery-user"

echo ""
echo "================================================"
echo -e "${GREEN}Setup complete!${NC}"
echo "================================================"
echo ""
echo "Next steps:"
echo "  1. Start Redis:  redis-server"
echo "  2. Pick a pattern:  cd patterns/1-subscription-broker"
echo "  3. Run it:  ./start.sh"
echo ""
