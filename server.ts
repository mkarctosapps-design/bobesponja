import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST']
    }
  });

  app.use(express.json());

  // In-memory session tracking for audit logs
  const sessions = new Map<string, { id: string; createdAt: string; status: string; endedAt?: string }>();

  app.get('/api/sessions', (req, res) => {
    res.json(Array.from(sessions.values()));
  });

  app.post('/api/sessions', (req, res) => {
    const { id } = req.body;
    const session = {
      id,
      createdAt: new Date().toISOString(),
      status: 'waiting'
    };
    sessions.set(id, session);
    res.json(session);
  });

  // Socket.io signaling
  io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    socket.on('join-room', ({ roomId, role }) => {
      socket.join(roomId);
      console.log(`Socket ${socket.id} joined room ${roomId} as ${role}`);
      socket.to(roomId).emit('peer-joined', { role, socketId: socket.id });
    });

    socket.on('offer', ({ roomId, offer }) => {
      socket.to(roomId).emit('offer', { offer, sender: socket.id });
    });

    socket.on('answer', ({ roomId, answer }) => {
      socket.to(roomId).emit('answer', { answer, sender: socket.id });
    });

    socket.on('ice-candidate', ({ roomId, candidate }) => {
      socket.to(roomId).emit('ice-candidate', { candidate, sender: socket.id });
    });

    socket.on('session-consent', ({ roomId, accepted }) => {
      const session = sessions.get(roomId);
      if (session) {
        session.status = accepted ? 'active' : 'rejected';
      }
      io.to(roomId).emit('session-consent', { accepted });
    });

    socket.on('end-session', ({ roomId }) => {
      const session = sessions.get(roomId);
      if (session) {
        session.status = 'ended';
        session.endedAt = new Date().toISOString();
      }
      io.to(roomId).emit('end-session');
    });

    socket.on('disconnect', () => {
      console.log('User disconnected:', socket.id);
    });
  });

  const isProduction = process.env.NODE_ENV === 'production' || fs.existsSync(path.resolve(__dirname, 'dist'));

  if (isProduction) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false }
    });
    app.use(vite.middlewares);
  }

  const PORT = process.env.PORT || 3000;
  httpServer.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
