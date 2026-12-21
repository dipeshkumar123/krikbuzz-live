import http from 'node:http';
import { config } from './config.js';
import { getDb } from './db.js';
import { WsHub } from './wsHub.js';
import { MatchSimulator } from './simulator.js';
import { createApp } from './app.js';

const db = getDb();
const server = http.createServer();
const hub = new WsHub(server, db);
const simulator = new MatchSimulator(db, hub);
const app = createApp(db, hub, simulator);

server.on('request', app);

server.listen(config.port, () => {
  console.log(`Krikbuzz Live server listening on http://localhost:${config.port}`);
  simulator.start(config.simulatorIntervalMs);
});

process.on('SIGTERM', () => {
  simulator.stop();
  hub.close();
  server.close();
});
