(() => {
  const socket = io();

  // elementos
  const usernameInput = document.getElementById('username');
  const btnJoin = document.getElementById('btn-join');
  const joinError = document.getElementById('join-error');
  const messageForm = document.getElementById('message-form');
  const messageInput = document.getElementById('message-input');
  const messagesEl = document.getElementById('messages');
  const usersList = document.getElementById('users');
  const roomsContainer = document.getElementById('rooms-container');
  const roomSelect = document.getElementById('room-select');
  const changeRoomBtn = document.getElementById('change-room');
  const privateIndicator = document.getElementById('private-indicator');
  const privateTargetSpan = document.getElementById('private-target');
  const clearPrivateBtn = document.getElementById('clear-private');
  const errorBox = document.getElementById('error-box');

  let myUsername = null;
  let currentRoom = 'global';
  let privateTarget = null;

  function showError(msg, timeout = 4000) {
    errorBox.textContent = msg;
    setTimeout(() => { if (errorBox.textContent === msg) errorBox.textContent = ''; }, timeout);
  }

  function addMessage(msg, options = {}) {
    const div = document.createElement('div');
    div.classList.add('msg');
    if (msg.system) div.classList.add('system');
    if (msg.from === myUsername && !msg.system && !msg.to) div.classList.add('self');

    const meta = document.createElement('div');
    meta.className = 'meta';
    // Melhor formatação de tempo
    const timeStr = msg.system ? new Date(msg.time).toLocaleTimeString() : `${msg.from} • ${new Date(msg.time).toLocaleTimeString()}`;
    meta.textContent = timeStr;

    const txt = document.createElement('div');
    txt.className = 'text';
    txt.textContent = msg.text;

    div.appendChild(meta);
    div.appendChild(txt);

    if (msg.to) {
      const badge = document.createElement('div');
      badge.style.fontSize = '12px';
      badge.style.color = '#374151';
      badge.textContent = `(privado para ${msg.to})`;
      div.appendChild(badge);
    }

    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function renderUsers(list) {
    usersList.innerHTML = '';
    list.forEach(u => {
      const li = document.createElement('li');
      li.textContent = u;
      if (u === myUsername) li.style.fontWeight = '600';
      li.addEventListener('click', () => {
        if (u === myUsername) return;
        privateTarget = u;
        privateTargetSpan.textContent = u;
        privateIndicator.classList.remove('hidden');
      });
      usersList.appendChild(li);
    });
  }

  btnJoin.addEventListener('click', () => {
    const name = usernameInput.value.trim();
    if (!name || name.length > 20) { // Validação básica no frontend
      joinError.textContent = 'Nome inválido (1-20 caracteres).';
      return;
    }
    joinError.textContent = '';
    socket.emit('join', { username: name, room: currentRoom }, (resp) => {
      if (!resp || !resp.ok) {
        joinError.textContent = resp && resp.error ? resp.error : 'Erro ao entrar.';
        return;
      }
      myUsername = name;
      document.getElementById('user-area').classList.add('hidden');
      roomsContainer.classList.remove('hidden');
      messageForm.classList.remove('hidden');
      addMessage({ system: true, from: 'Sistema', text: `Você entrou como ${name}`, time: new Date().toISOString() });
    });
  });

  messageForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = messageInput.value.trim();
    if (!text || text.length > 500) { // Validação no frontend
      showError('Mensagem vazia ou muito longa.');
      return;
    }
    const payload = { text };
    if (privateTarget) payload.to = privateTarget;

    socket.emit('send_message', payload, (ack) => {
      if (!ack || !ack.ok) {
        return showError(ack && ack.error ? ack.error : 'Erro ao enviar mensagem');
      }
      messageInput.value = '';
    });
  });

  // trocar sala
  changeRoomBtn.addEventListener('click', () => {
    const newRoom = roomSelect.value;
    if (newRoom === currentRoom) return;
    socket.emit('change_room', { newRoom }, (ack) => {
      if (!ack || !ack.ok) return showError(ack && ack.error ? ack.error : 'Erro ao trocar sala');
      currentRoom = newRoom;
      messagesEl.innerHTML = '';
      addMessage({ system: true, from: 'Sistema', text: `Você entrou na sala ${newRoom}`, time: new Date().toISOString() });
    });
  });

  clearPrivateBtn.addEventListener('click', () => {
    privateTarget = null;
    privateIndicator.classList.add('hidden');
    privateTargetSpan.textContent = '';
  });

  // eventos socket
  socket.on('history', (hist) => {
    messagesEl.innerHTML = '';
    hist.forEach(m => addMessage(m));
  });

  socket.on('system_message', (m) => addMessage(m));

  socket.on('message', (m) => addMessage(m));

  socket.on('users', (list) => renderUsers(list));

  // tratamento de erro de conexão (melhorado)
  socket.on('connect_error', (err) => {
    showError('Erro de conexão: ' + (err.message || err));
    // Tentativa de reconexão automática
    setTimeout(() => socket.connect(), 5000);
  });
  socket.on('disconnect', (reason) => {
    addMessage({ system: true, from: 'Sistema', text: 'Você foi desconectado: ' + reason, time: new Date().toISOString() });
  });
})();