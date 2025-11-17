const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const validator = require('validator'); // Adicionado para sanitização

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve arquivos estáticos
app.use(express.static(path.join(__dirname, 'public')));

// Dados em memória (troque por DB em produção)
const messages = {
  // roomName: [{ id, from, text, time, to (optional), system }]
  global: []
};
const users = {}; // socketId -> { username, room }
const usernameToSocket = {}; // username -> socketId

// Helpers
function now() {
  return new Date().toISOString();
}

// Socket.io
io.on('connection', (socket) => {
  console.log('Novo socket conectado:', socket.id);

  // join com username e opcional room
  socket.on('join', ({ username, room = 'global' }, ack) => {
    try {
      if (!username || typeof username !== 'string' || !username.trim() || username.length > 20) {
        return ack && ack({ ok: false, error: 'Nome inválido (1-20 caracteres)' });
      }
      username = username.trim();

      // garantir unicidade simples de username (pode ser ajustado)
      if (usernameToSocket[username]) {
        return ack && ack({ ok: false, error: 'Nome já em uso' });
      }

      users[socket.id] = { username, room };
      usernameToSocket[username] = socket.id;
      socket.join(room);

      // enviar histórico da sala
      const history = messages[room] || [];
      socket.emit('history', history);

      // notificar sala
      const sysMsg = {
        id: `sys-${Date.now()}`,
        from: 'Sistema',
        text: `${username} entrou na sala.`,
        time: now(),
        system: true
      };
      messages[room] = messages[room] || [];
      messages[room].push(sysMsg);
      io.to(room).emit('system_message', sysMsg);

      // atualizar lista de usuários na sala
      const userList = Object.values(users)
        .filter(u => u.room === room)
        .map(u => u.username);
      io.to(room).emit('users', userList);

      ack && ack({ ok: true });
    } catch (err) {
      console.error('Erro em join:', err);
      ack && ack({ ok: false, error: 'Erro no servidor' });
    }
  });

  socket.on('send_message', (payload, ack) => {
    try {
      const u = users[socket.id];
      if (!u) return ack && ack({ ok: false, error: 'Usuário não autenticado' });

      const { room } = u;
      let text = (payload && payload.text) ? String(payload.text).trim() : '';
      if (!text || text.length > 500) return ack && ack({ ok: false, error: 'Mensagem vazia ou muito longa' });

      // Sanitizar entrada para prevenir XSS
      text = validator.escape(text);

      // suporte a mensagem privada (payload.to = username)
      const message = {
        id: `${socket.id}-${Date.now()}`,
        from: u.username,
        text,
        time: now()
      };

      if (payload.to) {
        const targetSocketId = usernameToSocket[payload.to];
        if (!targetSocketId) {
          return ack && ack({ ok: false, error: 'Usuário destinatário não encontrado' });
        }
        message.to = payload.to;
        // enviar apenas para remetente e destinatário
        socket.emit('message', message);
        io.to(targetSocketId).emit('message', message);
        // opcional: não guardar mensagens privadas no histórico público
        ack && ack({ ok: true, private: true });
        return;
      }

      // mensagem pública na sala
      messages[room] = messages[room] || [];
      messages[room].push(message);
      // limitar histórico em memória
      if (messages[room].length > 200) messages[room].shift();

      io.to(room).emit('message', message);
      ack && ack({ ok: true });
    } catch (err) {
      console.error('Erro em send_message:', err);
      ack && ack({ ok: false, error: 'Erro no servidor' });
    }
  });

  // trocar de sala simples
  socket.on('change_room', ({ newRoom }, ack) => {
    try {
      const u = users[socket.id];
      if (!u) return ack && ack({ ok: false, error: 'Usuário não autenticado' });
      const oldRoom = u.room;
      socket.leave(oldRoom);
      socket.join(newRoom);
      users[socket.id].room = newRoom;

      // avisos de sistema
      const leaveMsg = {
        id: `sys-${Date.now()}-leave`,
        from: 'Sistema',
        text: `${u.username} saiu da sala ${oldRoom}.`,
        time: now(),
        system: true
      };
      const joinMsg = {
        id: `sys-${Date.now()}-join`,
        from: 'Sistema',
        text: `${u.username} entrou na sala ${newRoom}.`,
        time: now(),
        system: true
      };
      messages[oldRoom] = messages[oldRoom] || [];
      messages[newRoom] = messages[newRoom] || [];
      messages[oldRoom].push(leaveMsg);
      messages[newRoom].push(joinMsg);

      io.to(oldRoom).emit('system_message', leaveMsg);
      io.to(newRoom).emit('system_message', joinMsg);

      // atualizar listas de usuários nas duas salas
      const usersOld = Object.values(users).filter(x => x.room === oldRoom).map(x => x.username);
      const usersNew = Object.values(users).filter(x => x.room === newRoom).map(x => x.username);
      io.to(oldRoom).emit('users', usersOld);
      io.to(newRoom).emit('users', usersNew);

      // enviar histórico da nova sala ao cliente
      socket.emit('history', messages[newRoom] || []);
      ack && ack({ ok: true });
    } catch (err) {
      console.error('Erro em change_room:', err);
      ack && ack({ ok: false, error: 'Erro no servidor' });
    }
  });

  // desconexão
  socket.on('disconnect', (reason) => {
    const u = users[socket.id];
    if (u) {
      const { username, room } = u;
      delete usernameToSocket[username];
      delete users[socket.id];

      const sysMsg = {
        id: `sys-${Date.now()}-disc`,
        from: 'Sistema',
        text: `${username} desconectou.`,
        time: now(),
        system: true
      };
      messages[room] = messages[room] || [];
      messages[room].push(sysMsg);
      io.to(room).emit('system_message', sysMsg);

      const userList = Object.values(users).filter(x => x.room === room).map(x => x.username);
      io.to(room).emit('users', userList);
    }
    console.log('Socket desconectado:', socket.id, reason);
  });
});

// rota simples para checagem
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// iniciar servidor
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
});