#!/bin/bash
set -e

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

# Parse arguments
FLOOD_MODE=false
for arg in "$@"; do
  case $arg in
    --flood)
      FLOOD_MODE=true
      shift
      ;;
  esac
done

echo "=========================================="
echo "Pattern 2: Guaranteed Delivery"
if [[ "$FLOOD_MODE" == "true" ]]; then
  echo -e "${YELLOW}FLOOD MODE ENABLED${NC}"
fi
echo "=========================================="
echo ""

# Check prerequisites
command -v node >/dev/null 2>&1 || { echo "Node.js is required but not installed."; exit 1; }
command -v redis-cli >/dev/null 2>&1 || { echo "Redis is required but not installed. Install with: brew install redis"; exit 1; }
command -v rover >/dev/null 2>&1 || { echo "Rover CLI is required but not installed. Install with: curl -sSL https://rover.apollo.dev/nix/latest | sh"; exit 1; }
# Check for router binary (in current directory or PATH)
if [[ ! -x "./router" ]] && ! command -v router >/dev/null 2>&1; then
  echo "Apollo Router is required but not found."
  echo "Either place the 'router' binary in this directory or install it globally:"
  echo "  curl -sSL https://router.apollo.dev/download/nix/latest | sh"
  exit 1
fi

# Kill any existing processes on required ports
kill_port() {
  local pids=$(lsof -t -i :$1 2>/dev/null)
  if [[ -n "$pids" ]]; then
    echo -e "${YELLOW}Killing existing process on port $1${NC}"
    echo "$pids" | xargs kill -9 2>/dev/null
  fi
}

kill_port 3000
kill_port 4000
kill_port 4001
kill_port 4002

# Check if Redis is running
if ! redis-cli ping >/dev/null 2>&1; then
  echo -e "${YELLOW}Starting Redis...${NC}"
  redis-server --daemonize yes
  sleep 1
fi

echo -e "${GREEN}Redis is running${NC}"

# Clear stale subscriptions from Redis
echo -e "${YELLOW}Clearing stale subscriptions from Redis...${NC}"
redis-cli KEYS "subscription:*" | xargs -r redis-cli DEL 2>/dev/null || true

# Get the directory of this script
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Function to cleanup on exit
cleanup() {
  echo ""
  echo "Shutting down..."
  kill $(jobs -p) 2>/dev/null
  exit 0
}
trap cleanup SIGINT SIGTERM

echo ""
echo "Starting services..."
echo ""

# Start subscription broker
echo -e "${GREEN}Starting subscription broker on :4002${NC}"
cd "$DIR/subscription-broker" && npm run dev &
sleep 2

# Start subgraph
echo -e "${GREEN}Starting subgraph on :4001${NC}"
cd "$DIR/subgraph" && npm run dev &
sleep 2

# Start mystery user (local copy with SQLite support)
if [[ "$FLOOD_MODE" == "true" ]]; then
  echo -e "${GREEN}Starting mystery user service ${YELLOW}(FLOOD MODE)${NC}"
  cd "$DIR/mystery-user" && FLOOD_MODE=true FLOOD_MESSAGES_PER_SECOND=100 FLOOD_DURATION_SECONDS=10 npm run dev &
else
  echo -e "${GREEN}Starting mystery user service${NC}"
  cd "$DIR/mystery-user" && npm run dev &
fi
sleep 1

# Compose supergraph schema
echo ""
echo -e "${GREEN}Composing supergraph schema...${NC}"
cd "$DIR" && rover supergraph compose --config supergraph.yaml --elv2-license accept > supergraph.graphql

# Start router (use local binary if available)
echo -e "${GREEN}Starting Apollo Router on :4000${NC}"
if [[ -x "$DIR/router" ]]; then
  cd "$DIR" && ./router --config router.yaml --supergraph supergraph.graphql &
else
  cd "$DIR" && router --config router.yaml --supergraph supergraph.graphql &
fi
sleep 3

# Start frontend (local copy with cursor support)
echo -e "${GREEN}Starting frontend on :3000${NC}"
cd "$DIR/frontend" && npm run dev &

echo ""
echo "=========================================="
echo -e "${GREEN}All services running!${NC}"
echo "=========================================="
echo ""
echo "Open http://localhost:3000 in your browser to test subscriptions."
echo ""
echo "Services:"
echo "  Frontend:   http://localhost:3000"
echo "  Router:     http://localhost:4000"
echo "  Subgraph:   http://localhost:4001/graphql"
echo "  Broker:     http://localhost:4002"
echo ""
if [[ "$FLOOD_MODE" == "true" ]]; then
  echo "Flood mode: 100 msgs/sec for 10 seconds, then normal mode"
  echo "Check queue depth: curl http://localhost:4002/status"
  echo ""
fi
echo "Usage: ./start.sh [--flood]"
echo "  --flood  Enable flood mode to test backpressure"
echo ""
echo "Press Ctrl+C to stop all services"
echo ""

# Wait for all background jobs
wait
