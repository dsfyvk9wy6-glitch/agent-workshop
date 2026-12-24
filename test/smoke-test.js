// Baseline smoke test for The Workshop (current routes only; Phase 1 adds /api/tome)
// Run with: node test/smoke-test.js

const http = require('http');
const WebSocket = require('ws');

const HOST = 'localhost';
const PORT = 3000;
const WS_URL = 'ws://localhost:3000/ws';

function httpGet(path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: HOST, port: PORT, path, method: 'GET' }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => {
      req.destroy();
      reject(new Error('HTTP timeout'));
    });
    req.end();
  });
}

async function testHealth() {
  const { status, body } = await httpGet('/health');
  const json = JSON.parse(body);
  if (status !== 200 || json.status !== 'ok') throw new Error(`unexpected health response (${status})`);
  return '/health ok';
}

async function testJournal() {
  const { status, body } = await httpGet('/api/journal');
  const json = JSON.parse(body);
  if (status !== 200 || !json.ok || !Array.isArray(json.events)) throw new Error('journal response missing events');
  return '/api/journal ok';
}

async function testArchive() {
  const { status, body } = await httpGet('/api/archive');
  const json = JSON.parse(body);
  if (status !== 200 || !json.ok || !json.dateKey) throw new Error('archive response missing dateKey');
  return '/api/archive ok';
}

function testWebSocket() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('WebSocket timeout'));
    }, 5000);
    ws.on('message', (raw) => {
      clearTimeout(timer);
      try {
        const msg = JSON.parse(raw.toString());
        if (!Array.isArray(msg.events) || !Array.isArray(msg.stations)) {
          throw new Error('init message missing events/stations');
        }
        ws.close();
        resolve('WebSocket /ws init ok');
      } catch (err) {
        ws.terminate();
        reject(err);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function runTests() {
  console.log('=== Workshop Smoke Tests ===\n');
  const tests = [
    ['HTTP /health', testHealth],
    ['/api/journal', testJournal],
    ['/api/archive', testArchive],
    ['WebSocket /ws', testWebSocket],
  ];
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      const result = await fn();
      console.log(`✓ ${result}`);
    } catch (err) {
      failed++;
      console.log(`✗ ${name} failed: ${err.message}`);
    }
  }
  console.log(failed ? `\n${failed} test(s) failed` : '\nAll tests passed!');
  if (failed > 0) process.exit(1);
}

if (require.main === module) {
  runTests().catch((err) => {
    console.error('Test runner failed:', err);
    process.exit(1);
  });
}

module.exports = { runTests };
