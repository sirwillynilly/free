require('dotenv').config();
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const { AccessToken, RoomServiceClient } = require('livekit-server-sdk');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 8080;
const WS_PATH = process.env.WS_PATH || '/ws';

// ---------------- WebSocket signaling ----------------
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: WS_PATH });

let rooms = {}; // room -> set of clients

wss.on('connection', (ws) => {
  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg);
      const room = data.room || 'default';
      rooms[room] = rooms[room] || new Set();
      rooms[room].add(ws);

      // Broadcast to other clients in same room
      if (data.type === 'chat' || data.type === 'sync') {
        rooms[room].forEach(client => {
          if (client !== ws && client.readyState === WebSocket.OPEN) client.send(msg);
        });
      }

      // Handle join messages (update presence)
      if (data.type === 'join') {
        const presenceMsg = JSON.stringify({ type:'presence', count: rooms[room].size });
        rooms[room].forEach(client => { if(client.readyState===WebSocket.OPEN) client.send(presenceMsg); });
      }
    } catch (e) { console.error('ws msg parse error', e); }
  });

  ws.on('close', () => {
    for (const room in rooms) {
      rooms[room].delete(ws);
      const presenceMsg = JSON.stringify({ type:'presence', count: rooms[room].size });
      rooms[room].forEach(client => { if(client.readyState===WebSocket.OPEN) client.send(presenceMsg); });
    }
  });
});

// ---------------- LiveKit token endpoint ----------------
app.post('/token', async (req, res) => {
  const { identity, room } = req.body;
  if (!identity || !room) return res.status(400).json({ error: 'identity + room required' });

  const at = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    { identity, name: identity }
  );
  at.addGrant({ roomJoin: true, room: room, canPublish: true, canSubscribe: true });

  res.json({ token: at.toJwt(), url: process.env.LIVEKIT_URL });
});

server.listen(PORT, () => console.log(`WatchParty server listening on ${PORT}${WS_PATH}`));
