#!/bin/bash
# Smoke test for Workshop local development
# Run from repo root: ./scripts/smoke-local.sh

set -e
cd "$(dirname "$0")/.."

BASE="http://localhost:3000"

echo "=== Workshop Smoke Test ==="

# Check if server is running
if ! curl -s -m 5 "$BASE/health" | grep -q '"status":"ok"'; then
  echo "✗ Server not running on port 3000"
  echo "  Start with: node server.js"
  exit 1
fi

echo "✓ Server is running (/health ok)"

# Test WebSocket connection at /ws using the project's ws dependency
if node -e '
const WebSocket = require("ws");
const ws = new WebSocket("ws://localhost:3000/ws");
const timer = setTimeout(() => process.exit(1), 5000);
ws.on("message", (raw) => {
  clearTimeout(timer);
  try {
    const msg = JSON.parse(raw.toString());
    if (Array.isArray(msg.events) && Array.isArray(msg.stations)) {
      ws.close();
      process.exit(0);
    }
  } catch {}
  process.exit(1);
});
ws.on("error", () => process.exit(1));
'; then
  echo "✓ WebSocket /ws init ok"
else
  echo "✗ WebSocket /ws not reachable"
  exit 1
fi

# Test /api/journal endpoint
if curl -s -m 5 "$BASE/api/journal" | grep -q '"events"'; then
  echo "✓ Journal API working"
else
  echo "✗ Journal API not responding correctly"
  exit 1
fi

# Test /api/archive endpoint
if curl -s -m 5 "$BASE/api/archive" | grep -q '"dateKey"'; then
  echo "✓ Archive API working"
else
  echo "✗ Archive API not responding correctly"
  exit 1
fi

# Regression: date param must resolve to the same local date (not UTC-shifted)
TODAY=$(date +%Y-%m-%d)
if curl -s -m 5 "$BASE/api/archive?date=$TODAY" | grep -q "\"dateKey\":\"$TODAY\""; then
  echo "✓ Archive date query matches ($TODAY)"
else
  echo "✗ Archive date query mismatch for $TODAY"
  exit 1
fi

echo ""
echo "=== All smoke tests passed ==="
echo "Phase 1 adds its own /api/tome checks when built."
