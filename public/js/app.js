(function () {
  const SESSION_KEY = 'marhab_user_id';
  const THEME_KEY = 'marhab_theme';
  const DATA_SAVER_KEY = 'marhab_data_saver';
  const SERVER_URL_KEY = 'marhab_server_url';

  const isNative = Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const API_BASE = isNative
    ? (localStorage.getItem(SERVER_URL_KEY) || 'https://marhab-sudan-chat.onrender.com')
    : '';

  let socket = null;
  let currentUser = null;
  let contacts = [];
  let chats = [];
  let activeChat = null;
  let activeMessages = [];
  let currentFilter = 'all';
  let searchQuery = '';
  let replyingTo = null;
  let dataSaver = localStorage.getItem(DATA_SAVER_KEY) === '1';
  let typingTimeout = null;
  let pendingPhone = '';

  const EMOJIS = [
    '🇸🇩', '❤️', '😂', '😊', '🙏', '👍', '✨',
    '🔥', '🎉', '🤝', '☕', '🌙', '🌟', '💯',
    '😍', '🤔', '😭', '👏', '🙌', '📞', '🎙️'
  ];

  // DOM Elements
  const authScreen = document.getElementById('auth-screen');
  const appShell = document.getElementById('app-shell');
  const phoneForm = document.getElementById('phone-form');
  const otpForm = document.getElementById('otp-form');
  const phoneInput = document.getElementById('phone-input');
  const otpInput = document.getElementById('otp-input');
  const nameInput = document.getElementById('name-input');
  const cityInput = document.getElementById('city-input');
  const newUserFields = document.getElementById('new-user-fields');
  const demoOtpNotice = document.getElementById('demo-otp-notice');
  const phoneError = document.getElementById('phone-error');
  const otpError = document.getElementById('otp-error');

  const myAvatar = document.getElementById('my-avatar');
  const myName = document.getElementById('my-name');
  const myPhone = document.getElementById('my-phone');
  const chatListEl = document.getElementById('chat-list');
  const chatSearchEl = document.getElementById('chat-search');
  const emptyChatState = document.getElementById('empty-chat-state');
  const activeChatEl = document.getElementById('active-chat');
  const peerAvatar = document.getElementById('peer-avatar');
  const peerNameEl = document.getElementById('peer-name');
  const peerStatusEl = document.getElementById('peer-status');
  const messagesContainer = document.getElementById('messages-container');

  const messageInput = document.getElementById('message-input');
  const sendBtn = document.getElementById('send-btn');
  const voiceBtn = document.getElementById('voice-btn');
  const recordingBar = document.getElementById('recording-bar');
  const textInputWrap = document.getElementById('text-input-wrap');
  const recTimer = document.getElementById('rec-timer');
  const cancelRecBtn = document.getElementById('cancel-rec-btn');
  const imageInput = document.getElementById('image-input');
  const emojiBtn = document.getElementById('emoji-btn');
  const emojiPicker = document.getElementById('emoji-picker');

  const replyPreview = document.getElementById('reply-preview');
  const replyPreviewSender = document.getElementById('reply-preview-sender');
  const replyPreviewText = document.getElementById('reply-preview-text');

  // --- Initialization ---
  initTheme();
  initDataSaver();
  initEmojiPicker();
  bindEvents();

  const savedUserId = localStorage.getItem(SESSION_KEY);
  if (savedUserId) {
    bootstrapApp(savedUserId);
  }

  function initTheme() {
    if (localStorage.getItem(THEME_KEY) === 'dark') {
      document.body.classList.add('dark');
    }
  }

  function initDataSaver() {
    const btn = document.getElementById('data-saver-btn');
    const banner = document.getElementById('data-saver-banner');
    btn.classList.toggle('active-toggle', dataSaver);
    btn.setAttribute('aria-pressed', String(dataSaver));
    banner.hidden = !dataSaver;
  }

  function initEmojiPicker() {
    emojiPicker.innerHTML = EMOJIS.map(
      (e) => `<button type="button" class="emoji-item">${e}</button>`
    ).join('');
    emojiPicker.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.emoji-item');
      if (!btn) return;
      messageInput.value += btn.textContent;
      toggleSendMicButtons();
      messageInput.focus();
      emojiPicker.hidden = true;
    });
  }

  function bindEvents() {
    phoneForm.addEventListener('submit', handleRequestOtp);
    otpForm.addEventListener('submit', handleVerifyOtp);
    document.getElementById('back-to-phone-btn').addEventListener('click', () => {
      otpForm.hidden = true;
      phoneForm.hidden = false;
      otpError.hidden = true;
    });

    document.getElementById('theme-toggle-btn').addEventListener('click', () => {
      document.body.classList.toggle('dark');
      localStorage.setItem(THEME_KEY, document.body.classList.contains('dark') ? 'dark' : 'light');
    });

    document.getElementById('data-saver-btn').addEventListener('click', () => {
      dataSaver = !dataSaver;
      localStorage.setItem(DATA_SAVER_KEY, dataSaver ? '1' : '0');
      initDataSaver();
      if (activeChat) renderMessages();
    });

    document.getElementById('logout-btn').addEventListener('click', () => {
      localStorage.removeItem(SESSION_KEY);
      window.location.reload();
    });

    chatSearchEl.addEventListener('input', (e) => {
      searchQuery = e.target.value.trim().toLowerCase();
      renderChatList();
    });

    document.querySelectorAll('.pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        currentFilter = pill.dataset.filter;
        renderChatList();
      });
    });

    document.getElementById('mobile-back-btn').addEventListener('click', () => {
      appShell.classList.remove('chat-open');
    });

    messageInput.addEventListener('input', () => {
      toggleSendMicButtons();
      autoResizeTextarea();
      emitTyping();
    });

    messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendTextMessage();
      }
    });

    sendBtn.addEventListener('click', sendTextMessage);

    emojiBtn.addEventListener('click', () => {
      emojiPicker.hidden = !emojiPicker.hidden;
    });

    document.getElementById('cancel-reply-btn').addEventListener('click', clearReply);

    // Voice recording
    let isRecording = false;
    voiceBtn.addEventListener('click', async () => {
      if (!activeChat) return;
      if (!isRecording) {
        try {
          isRecording = true;
          voiceBtn.classList.add('recording');
          textInputWrap.hidden = true;
          recordingBar.hidden = false;
          recTimer.textContent = '00:00';
          await window.MarhabVoice.start((timeStr) => {
            recTimer.textContent = timeStr;
          });
        } catch (err) {
          isRecording = false;
          voiceBtn.classList.remove('recording');
          textInputWrap.hidden = false;
          recordingBar.hidden = true;
          alert(err.message || 'تعذر تشغيل الميكروفون');
        }
      } else {
        isRecording = false;
        voiceBtn.classList.remove('recording');
        textInputWrap.hidden = false;
        recordingBar.hidden = true;
        const result = await window.MarhabVoice.stop();
        if (result && result.dataUrl) {
          sendMessagePayload({
            type: 'audio',
            content: result.dataUrl,
            audioDuration: result.duration
          });
        }
      }
    });

    cancelRecBtn.addEventListener('click', () => {
      isRecording = false;
      window.MarhabVoice.cancel();
      voiceBtn.classList.remove('recording');
      textInputWrap.hidden = false;
      recordingBar.hidden = true;
    });

    // Image Upload (compressed on client for Sudan low-bandwidth optimization)
    imageInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file || !activeChat) return;
      try {
        const compressed = await compressImage(file, dataSaver ? 600 : 1024, dataSaver ? 0.55 : 0.78);
        sendMessagePayload({ type: 'image', content: compressed });
      } catch (err) {
        alert('تعذر معالجة الصورة');
      }
      imageInput.value = '';
    });

    // Group Modal
    document.getElementById('new-group-btn').addEventListener('click', openGroupModal);
    document.getElementById('close-group-modal').addEventListener('click', () => {
      document.getElementById('group-modal').hidden = true;
    });
    document.getElementById('create-group-form').addEventListener('submit', handleCreateGroup);

    // Profile Modal
    document.getElementById('profile-btn').addEventListener('click', openProfileModal);
    document.getElementById('close-profile-modal').addEventListener('click', () => {
      document.getElementById('profile-modal').hidden = true;
    });
    document.getElementById('profile-form').addEventListener('submit', handleSaveProfile);

    // WebRTC Calls
    document.getElementById('voice-call-btn').addEventListener('click', () => startPeerCall('audio'));
    document.getElementById('video-call-btn').addEventListener('click', () => startPeerCall('video'));
  }

  function ensureAuthSocket() {
    if (!socket) {
      socket = io(API_BASE || undefined);
    }
    return socket;
  }

  function emitWithAck(event, payload) {
    return new Promise((resolve, reject) => {
      const s = ensureAuthSocket();
      const timer = setTimeout(() => reject(new Error('timeout')), 6000);
      s.emit(event, payload, (resp) => {
        clearTimeout(timer);
        resolve(resp);
      });
    });
  }

  // --- Auth Handlers ---
  async function handleRequestOtp(e) {
    e.preventDefault();
    phoneError.hidden = true;
    const rawPhone = phoneInput.value.trim();

    try {
      let data = null;
      let ok = false;
      try {
        const res = await fetch(API_BASE + '/api/auth/request-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: rawPhone })
        });
        if (res.status !== 403) {
          data = await res.json();
          ok = res.ok;
        }
      } catch {
        // Fallback to Socket.IO below
      }

      if (!data) {
        data = await emitWithAck('auth:request_otp', { phone: rawPhone });
        ok = Boolean(data && data.ok);
      }

      if (!ok) {
        phoneError.textContent = data?.error || 'حدث خطأ';
        phoneError.hidden = false;
        return;
      }

      pendingPhone = data.phone;
      phoneForm.hidden = true;
      otpForm.hidden = false;
      newUserFields.hidden = data.isExistingUser;
      if (data.whatsappSent) {
        demoOtpNotice.textContent = `الشبكة: ${data.carrier} • تم إرسال رمز التحقق عبر واتساب إلى ${data.phone}`;
        otpInput.value = '';
      } else {
        demoOtpNotice.textContent = `الشبكة: ${data.carrier} • وضع التجربة (أضف مفاتيح واتساب للإرسال الحقيقي) • الرمز: ${data.demoOtp}`;
        otpInput.value = data.demoOtp;
      }
      otpInput.focus();
    } catch {
      phoneError.textContent = 'تعذر الاتصال بالخادم';
      phoneError.hidden = false;
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    otpError.hidden = true;
    const payload = {
      phone: pendingPhone,
      otp: otpInput.value.trim(),
      name: nameInput.value.trim(),
      city: cityInput.value
    };

    try {
      let data = null;
      let ok = false;
      try {
        const res = await fetch(API_BASE + '/api/auth/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (res.status !== 403) {
          data = await res.json();
          ok = res.ok;
        }
      } catch {
        // Fallback to Socket.IO below
      }

      if (!data) {
        data = await emitWithAck('auth:verify_otp', payload);
        ok = Boolean(data && data.ok);
      }

      if (!ok) {
        otpError.textContent = data?.error || 'رمز التحقق غير صحيح';
        otpError.hidden = false;
        return;
      }

      localStorage.setItem(SESSION_KEY, data.user.id);
      await bootstrapApp(data.user.id);
    } catch {
      otpError.textContent = 'تعذر التحقق من الرمز';
      otpError.hidden = false;
    }
  }

  // --- App Bootstrap ---
  async function bootstrapApp(userId) {
    try {
      const res = await fetch(`/api/bootstrap/${userId}`);
      if (!res.ok) {
        localStorage.removeItem(SESSION_KEY);
        return;
      }
      const data = await res.json();
      currentUser = data.user;
      contacts = data.contacts;
      chats = data.chats;

      authScreen.hidden = true;
      appShell.hidden = false;

      renderMyProfile();
      renderChatList();
      connectSocket();
    } catch (err) {
      console.error('Bootstrap failed:', err);
    }
  }

  function renderMyProfile() {
    myName.textContent = currentUser.name;
    myPhone.textContent = `${currentUser.phone} • ${currentUser.city || 'السودان'}`;
    myAvatar.textContent = currentUser.name.trim().charAt(0);
    myAvatar.style.backgroundColor = currentUser.avatarColor || '#0b5d4b';
  }

  function connectSocket() {
    if (socket) socket.disconnect();
    socket = io(API_BASE || undefined);

    socket.on('connect', () => {
      socket.emit('auth:register', { userId: currentUser.id });
    });

    window.MarhabCall.init(socket, currentUser);

    socket.on('message:new', (msg) => {
      // Update chat list summary
      const chat = chats.find((c) => c.chatId === msg.chatId);
      if (chat) {
        chat.lastMessage = msg;
        if (!activeChat || activeChat.chatId !== msg.chatId) {
          if (msg.senderId !== currentUser.id) {
            chat.unreadCount = (chat.unreadCount || 0) + 1;
          }
        }
        chats.sort((a, b) => (b.lastMessage?.timestamp || 0) - (a.lastMessage?.timestamp || 0));
        renderChatList();
      } else {
        bootstrapApp(currentUser.id);
      }

      if (activeChat && activeChat.chatId === msg.chatId) {
        if (!activeMessages.some((m) => m.id === msg.id)) {
          activeMessages.push(msg);
          renderMessages();
        }
        if (msg.senderId !== currentUser.id) {
          markActiveChatRead();
        }
      }
    });

    socket.on('message:read_ack', ({ chatId, messageIds }) => {
      if (activeChat && activeChat.chatId === chatId) {
        activeMessages.forEach((m) => {
          if (messageIds.includes(m.id)) m.status = 'read';
        });
        renderMessages();
      }
    });

    socket.on('typing:start', ({ chatId, userName }) => {
      if (activeChat && activeChat.chatId === chatId) {
        peerStatusEl.textContent = `${userName || ''} يكتب الآن...`;
        peerStatusEl.classList.add('typing');
      }
    });

    socket.on('typing:stop', ({ chatId }) => {
      if (activeChat && activeChat.chatId === chatId) {
        updatePeerStatusText();
      }
    });

    socket.on('user:status', ({ userId, online, lastSeen }) => {
      const chat = chats.find((c) => c.peerId === userId);
      if (chat) {
        chat.online = online;
        chat.lastSeen = lastSeen;
        renderChatList();
      }
      if (activeChat && activeChat.peerId === userId) {
        activeChat.online = online;
        activeChat.lastSeen = lastSeen;
        updatePeerStatusText();
      }
    });

    socket.on('group:created', () => {
      bootstrapApp(currentUser.id);
    });
  }

  // --- Chat List & Selection ---
  function renderChatList() {
    const filtered = chats.filter((c) => {
      if (currentFilter === 'unread' && !(c.unreadCount > 0)) return false;
      if (currentFilter === 'groups' && c.chatType !== 'group') return false;
      if (searchQuery) {
        const hay = `${c.title} ${c.subtitle || ''}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      chatListEl.innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:0.9rem;">لا توجد محادثات مطابقة</div>`;
      return;
    }

    chatListEl.innerHTML = filtered
      .map((chat) => {
        const isActive = activeChat && activeChat.chatId === chat.chatId;
        const last = chat.lastMessage;
        let preview = chat.subtitle || 'ابدأ المحادثة الآن';
        if (last) {
          if (last.type === 'audio') preview = '🎙️ رسالة صوتية';
          else if (last.type === 'image') preview = '📸 صورة';
          else preview = last.content;
        }
        const timeStr = last ? formatTime(last.timestamp) : '';

        return `
          <div class="chat-item ${isActive ? 'active' : ''}" data-chat-id="${chat.chatId}" role="listitem">
            <div class="avatar ${chat.online ? 'online' : ''}" style="background:${chat.avatarColor || '#0b5d4b'}">
              ${escapeHtml(chat.title.trim().charAt(0))}
            </div>
            <div class="chat-item-body">
              <div class="chat-item-top">
                <span class="chat-item-title">${escapeHtml(chat.title)}</span>
                <span class="chat-item-time">${timeStr}</span>
              </div>
              <div class="chat-item-bottom">
                <span class="chat-item-preview">${escapeHtml(preview)}</span>
                ${chat.unreadCount > 0 ? `<span class="unread-badge">${chat.unreadCount}</span>` : ''}
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    chatListEl.querySelectorAll('.chat-item').forEach((item) => {
      item.addEventListener('click', () => openChat(item.dataset.chatId));
    });
  }

  async function openChat(chatId) {
    const chat = chats.find((c) => c.chatId === chatId);
    if (!chat) return;

    activeChat = chat;
    chat.unreadCount = 0;
    clearReply();

    emptyChatState.hidden = true;
    activeChatEl.hidden = false;
    appShell.classList.add('chat-open');

    peerAvatar.textContent = chat.title.trim().charAt(0);
    peerAvatar.style.backgroundColor = chat.avatarColor || '#0b5d4b';
    peerNameEl.textContent = chat.title;
    updatePeerStatusText();

    const isDirect = chat.chatType === 'direct';
    document.getElementById('voice-call-btn').hidden = !isDirect;
    document.getElementById('video-call-btn').hidden = !isDirect;

    renderChatList();

    const res = await fetch(`/api/messages/${encodeURIComponent(chatId)}`);
    const data = await res.json();
    activeMessages = data.messages || [];
    renderMessages();
    markActiveChatRead();
  }

  function updatePeerStatusText() {
    if (!activeChat) return;
    peerStatusEl.classList.remove('typing');
    if (activeChat.chatType === 'group') {
      peerStatusEl.textContent = activeChat.subtitle || 'مجموعة';
    } else if (activeChat.online) {
      peerStatusEl.textContent = 'متصل الآن';
    } else {
      peerStatusEl.textContent = activeChat.lastSeen
        ? `آخر ظهور ${formatTime(activeChat.lastSeen)}`
        : 'غير متصل';
    }
  }

  function markActiveChatRead() {
    if (!socket || !activeChat) return;
    socket.emit('message:read', {
      chatId: activeChat.chatId,
      userId: currentUser.id,
      peerId: activeChat.peerId || null
    });
  }

  // --- Messages Rendering & Sending ---
  function renderMessages() {
    messagesContainer.innerHTML = activeMessages
      .map((msg) => {
        if (msg.type === 'system') {
          return `<div class="msg-row system"><span class="system-pill">${escapeHtml(msg.content)}</span></div>`;
        }

        const isOut = msg.senderId === currentUser.id;
        let bodyHtml = '';

        if (msg.type === 'image') {
          if (dataSaver) {
            bodyHtml = `<button class="btn btn-ghost" onclick="this.outerHTML='<img class=\\'msg-image\\' src=\\'${msg.content}\\' alt=\\'صورة\\'>'">📷 عرض الصورة (توفير البيانات)</button>`;
          } else {
            bodyHtml = `<img class="msg-image" src="${msg.content}" alt="صورة مرسلة" loading="lazy" />`;
          }
        } else if (msg.type === 'audio') {
          bodyHtml = `
            <div class="msg-audio-wrap">
              <audio controls preload="metadata" src="${msg.content}"></audio>
              ${msg.audioDuration ? `<span style="font-size:0.75rem;color:var(--text-muted)">${escapeHtml(msg.audioDuration)}</span>` : ''}
            </div>
          `;
        } else {
          bodyHtml = `<p class="msg-text">${escapeHtml(msg.content)}</p>`;
        }

        const replyHtml = msg.replyTo
          ? `<div class="msg-reply-box"><strong>${escapeHtml(msg.replyTo.senderName)}</strong><span>${escapeHtml(msg.replyTo.preview)}</span></div>`
          : '';

        const senderHeader =
          !isOut && activeChat.chatType === 'group'
            ? `<div class="msg-sender-name">${escapeHtml(msg.senderName)}</div>`
            : '';

        let ticks = '';
        if (isOut) {
          if (msg.status === 'read') ticks = '<span class="msg-ticks read">✓✓</span>';
          else if (msg.status === 'delivered') ticks = '<span class="msg-ticks">✓✓</span>';
          else ticks = '<span class="msg-ticks">✓</span>';
        }

        return `
          <div class="msg-row ${isOut ? 'outgoing' : 'incoming'}">
            <div class="msg-bubble">
              ${senderHeader}
              ${replyHtml}
              ${bodyHtml}
              <div class="msg-meta">
                <button class="msg-reply-trigger" data-msg-id="${msg.id}" title="رد">↩</button>
                <span>${formatTime(msg.timestamp)}</span>
                ${ticks}
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    messagesContainer.querySelectorAll('.msg-reply-trigger').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msg = activeMessages.find((m) => m.id === btn.dataset.msgId);
        if (msg) setReply(msg);
      });
    });

    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  function sendTextMessage() {
    const text = messageInput.value.trim();
    if (!text || !activeChat) return;

    messageInput.value = '';
    autoResizeTextarea();
    toggleSendMicButtons();

    sendMessagePayload({ type: 'text', content: text });
  }

  function sendMessagePayload({ type, content, audioDuration }) {
    if (!activeChat || !socket) return;

    const payload = {
      chatId: activeChat.chatId,
      chatType: activeChat.chatType,
      senderId: currentUser.id,
      recipientId: activeChat.peerId || null,
      type,
      content,
      audioDuration: audioDuration || null,
      replyTo: replyingTo
    };

    clearReply();

    socket.emit('message:send', payload, (res) => {
      if (res && res.ok && res.message) {
        if (!activeMessages.some((m) => m.id === res.message.id)) {
          activeMessages.push(res.message);
          renderMessages();
        }
        const chat = chats.find((c) => c.chatId === activeChat.chatId);
        if (chat) {
          chat.lastMessage = res.message;
          chats.sort((a, b) => (b.lastMessage?.timestamp || 0) - (a.lastMessage?.timestamp || 0));
          renderChatList();
        }
      }
    });
  }

  function setReply(msg) {
    let preview = msg.content;
    if (msg.type === 'audio') preview = '🎙️ رسالة صوتية';
    else if (msg.type === 'image') preview = '📸 صورة';

    replyingTo = {
      id: msg.id,
      senderName: msg.senderName,
      preview: preview.slice(0, 60)
    };
    replyPreviewSender.textContent = replyingTo.senderName;
    replyPreviewText.textContent = replyingTo.preview;
    replyPreview.hidden = false;
    messageInput.focus();
  }

  function clearReply() {
    replyingTo = null;
    replyPreview.hidden = true;
  }

  function toggleSendMicButtons() {
    const hasText = messageInput.value.trim().length > 0;
    sendBtn.hidden = !hasText;
    voiceBtn.hidden = hasText;
  }

  function autoResizeTextarea() {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 110) + 'px';
  }

  function emitTyping() {
    if (!socket || !activeChat) return;
    socket.emit('typing:start', {
      chatId: activeChat.chatId,
      chatType: activeChat.chatType,
      userId: currentUser.id,
      userName: currentUser.name,
      recipientId: activeChat.peerId || null
    });

    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
      socket.emit('typing:stop', {
        chatId: activeChat.chatId,
        chatType: activeChat.chatType,
        userId: currentUser.id,
        recipientId: activeChat.peerId || null
      });
    }, 1200);
  }

  // --- Group & Profile Modals ---
  function openGroupModal() {
    const list = document.getElementById('group-members-list');
    list.innerHTML = contacts
      .map(
        (c) => `
      <label class="member-option">
        <input type="checkbox" value="${c.id}" checked />
        <span>${escapeHtml(c.name)} (${escapeHtml(c.city || 'السودان')})</span>
      </label>
    `
      )
      .join('');
    document.getElementById('group-modal').hidden = false;
  }

  async function handleCreateGroup(e) {
    e.preventDefault();
    const name = document.getElementById('group-name-input').value.trim();
    const description = document.getElementById('group-desc-input').value.trim();
    const memberIds = Array.from(
      document.querySelectorAll('#group-members-list input:checked')
    ).map((el) => el.value);

    const res = await fetch(API_BASE + '/api/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        description,
        creatorId: currentUser.id,
        memberIds
      })
    });

    if (res.ok) {
      const data = await res.json();
      document.getElementById('group-modal').hidden = true;
      document.getElementById('group-name-input').value = '';
      document.getElementById('group-desc-input').value = '';
      await bootstrapApp(currentUser.id);
      openChat(data.group.id);
    }
  }

  function openProfileModal() {
    document.getElementById('profile-name-input').value = currentUser.name;
    document.getElementById('profile-about-input').value = currentUser.about || '';
    document.getElementById('profile-city-input').value = currentUser.city || '';
    document.getElementById('profile-modal').hidden = false;
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    const name = document.getElementById('profile-name-input').value.trim();
    const about = document.getElementById('profile-about-input').value.trim();
    const city = document.getElementById('profile-city-input').value.trim();

    const res = await fetch(`/api/profile/${currentUser.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, about, city })
    });

    if (res.ok) {
      const data = await res.json();
      currentUser = data.user;
      renderMyProfile();
      document.getElementById('profile-modal').hidden = true;
    }
  }

  function startPeerCall(callType) {
    if (!activeChat || activeChat.chatType !== 'direct') return;
    const peer = contacts.find((c) => c.id === activeChat.peerId);
    if (peer) {
      window.MarhabCall.startCall(peer, callType);
    }
  }

  // --- Utilities ---
  function compressImage(file, maxDim, quality) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function formatTime(ts) {
    return new Date(ts).toLocaleTimeString('ar-SD', {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
})();
