import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';
import RedisClient from './redisClient.js';
import LiveKitServer from './livekit.js';
import { v4 as uuidv4 } from 'uuid';
import helmet from 'helmet';
import cors from 'cors';

const PORT = process.env.PORT || 8080;
const WS_PATH = process.env.WS_PATH || '/ws';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

const redis = RedisClient(REDIS_URL);

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(process.cwd(), 'public')));

app.get('/health', (req, res) => res.json({ ok: true }));

// LiveKit Token Endpoint
app.post('/token', async (req, res) => {
  try {
    const { identity, room } = req.body;
    if (!identity) return res.status(400).json({ error: 'identity required' });

    const token = LiveKitServer.createJoinToken({ identity, room });
    return res.json({ token, url: process.env.LIVEKIT_URL || '' });

  } catch (e) {
    console.error('token error', e);
    return res.status(500).json({ error: 'token error' });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

const clients = new Map();

// Upgrade to WebSocket
server.on('upgrade', (req, socket, head) => {
  if (req.url && req.url.startsWith(WS_PATH)) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  } else socket.destroy();
});

// New WebSocket Connection
wss.on('connection', (ws, req) => {
  ws.id = uuidv4();
  ws.room = null;
  clients.set(ws.id, ws);

  console.log('ws connected', ws.id);

  ws.on('message', async (buf) => {
    try {
      const msg = JSON.parse(buf.toString());

      if (msg.type === 'join') {
        ws.room = msg.room;
        await redis.publish(`room:${ws.room}`, JSON.stringify({ type: 'presence', action: 'join' }));
        return;
      }

      if (msg.type === 'leave') {
        await redis.publish(`room:${ws.room}`, JSON.stringify({ type: 'presence', action: 'leave' }));
        ws.room = null;
        return;
      }

      if (msg.type === 'chat' || msg.type === 'sync') {
        await redis.publish(`events:${msg.room}`, JSON.stringify(msg));
      }

    } catch (e) {
      console.error('ws msg parse error', e);
    }
  });

  ws.on('close', async () => {
    console.log('ws closed', ws.id);
    if (ws.room) await redis.publish(`room:${ws.room}`, JSON.stringify({ type: 'presence', action: 'leave' }));
    clients.delete(ws.id);
  });
});

// Redis Subscriber
async function subscribe() {
  const sub = redis.duplicate();
  await sub.connect();

  await sub.pSubscribe('events:*', (pattern, channel, message) => {
    try {
      const msg = JSON.parse(message);
      const room = channel.split(':')[1];

      for (const [id, ws] of clients) {
        if (ws.room === room && ws.readyState === 1) {
          ws.send(JSON.stringify(msg));
        }
      }

    } catch (e) {
      console.error('redis event parse', e);
    }
  });

  console.log('Subscribed to redis events');
}
subscribe().catch(console.error);

server.listen(PORT, () => console.log('WatchParty server listening on', PORT));
