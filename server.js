const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const store = require('./lib/store');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 15 * 1024 * 1024 // 15MB for voice notes & compressed images
});

const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// In-memory OTP store (for demo/local verification)
const pendingOtps = new Map();
// Active socket connections: userId -> Set<socketId>
const onlineUsers = new Map();

/**
 * Normalize & validate Sudanese phone numbers (+249)
 * Accepts formats: 0912345678, 912345678, +249912345678, 00249912345678
 */
function normalizeSudanPhone(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let digits = raw.replace(/[\s\-()]/g, '');

  if (digits.startsWith('00249')) {
    digits = digits.slice(5);
  } else if (digits.startsWith('+249')) {
    digits = digits.slice(4);
  } else if (digits.startsWith('249') && digits.length === 12) {
    digits = digits.slice(3);
  } else if (digits.startsWith('0') && digits.length === 10) {
    digits = digits.slice(1);
  }

  // Sudanese mobile numbers after +249 are 9 digits starting with 9 or 1
  if (!/^[19]\d{8}$/.test(digits)) {
    return null;
  }

  return '+249' + digits;
}

function detectSudanCarrier(normalizedPhone) {
  const prefix = normalizedPhone.slice(4, 6);
  if (['91', '96', '90'].includes(prefix)) return 'زين السودان';
  if (['92', '99'].includes(prefix)) return 'إم تي إن السودان';
  if (['11', '12', '15'].includes(prefix)) return 'سوداني';
  return 'شبكة السودان';
}

// Allow Capacitor Android APK & cross-origin clients to connect
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

async function sendWhatsAppOtp(normalizedPhone, otp) {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const templateName = process.env.WHATSAPP_OTP_TEMPLATE || 'marhab_otp';
  const langCode = process.env.WHATSAPP_OTP_LANG || 'ar';

  if (!token || !phoneNumberId) {
    return { sent: false, reason: 'missing_credentials' };
  }

  const to = normalizedPhone.replace(/^\+/, '');
  const url = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: langCode },
        components: [
          {
            type: 'body',
            parameters: [{ type: 'text', text: otp }]
          },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: otp }]
          }
        ]
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error('WhatsApp Cloud API error:', response.status, errText);
    return { sent: false, reason: 'api_error', details: errText };
  }

  return { sent: true };
}

// --- REST APIs ---

app.get('/api/auth/config', (req, res) => {
  res.json({
    googleEnabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
  });
});

app.get('/auth/google', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(400).send('Google OAuth is not configured on the server.');
  }

  const baseUrl = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
  const redirectUri = `${baseUrl}/auth/google/callback`;
  const state = req.query.client === 'apk' ? 'apk' : 'web';

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account',
    state
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get('/auth/google/callback', async (req, res) => {
  const { code, state } = req.query;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!code || !clientId || !clientSecret) {
    return res.redirect('/?auth_error=google_failed');
  }

  try {
    const baseUrl = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    const redirectUri = `${baseUrl}/auth/google/callback`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(code),
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      })
    });

    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      return res.redirect('/?auth_error=google_token_failed');
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const profile = await profileRes.json();

    const user = store.upsertGoogleUser({
      googleId: profile.sub,
      email: profile.email,
      name: profile.name,
      picture: profile.picture
    });

    if (state === 'apk') {
      return res.redirect(`sd.marhab.chat://auth?uid=${encodeURIComponent(user.id)}`);
    }
    return res.redirect(`/?uid=${encodeURIComponent(user.id)}`);
  } catch (err) {
    console.error('Google OAuth callback error:', err);
    return res.redirect('/?auth_error=google_exception');
  }
});

app.post('/api/auth/google-quick', (req, res) => {
  const { email, name, city } = req.body;
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح (مثال: name@gmail.com)' });
  }

  const user = store.upsertGoogleUser({
    email: cleanEmail,
    name: name?.trim() || undefined,
    city: city?.trim() || 'الخرطوم'
  });

  res.json({ ok: true, user });
});

app.post('/api/auth/request-otp', async (req, res) => {
  const normalized = normalizeSudanPhone(req.body.phone);
  if (!normalized) {
    return res.status(400).json({
      error: 'يرجى إدخال رقم هاتف سوداني صحيح (مثال: 0912345678 أو 249912345678+)'
    });
  }

  const otp = String(Math.floor(1000 + Math.random() * 9000));
  pendingOtps.set(normalized, {
    otp,
    expiresAt: Date.now() + 5 * 60 * 1000
  });

  const existing = store.findUserByPhone(normalized);
  const carrier = detectSudanCarrier(normalized);
  const waResult = await sendWhatsAppOtp(normalized, otp);

  res.json({
    ok: true,
    phone: normalized,
    carrier,
    isExistingUser: Boolean(existing),
    existingName: existing?.name || null,
    existingCity: existing?.city || null,
    whatsappSent: waResult.sent,
    // Only expose demoOtp when WhatsApp Cloud API credentials are not configured
    demoOtp: waResult.sent ? null : otp
  });
});

app.post('/api/auth/verify-otp', (req, res) => {
  const normalized = normalizeSudanPhone(req.body.phone);
  const { otp, name, city } = req.body;

  if (!normalized) {
    return res.status(400).json({ error: 'رقم الهاتف غير صالح' });
  }

  const record = pendingOtps.get(normalized);
  const isWhatsAppConfigured = Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
  const isDemoBypass = !isWhatsAppConfigured && String(otp).trim() === '1234';
  if ((!record || record.otp !== String(otp).trim()) && !isDemoBypass) {
    return res.status(400).json({ error: 'رمز التحقق غير صحيح أو منتهي الصلاحية' });
  }

  if (record && record.expiresAt < Date.now()) {
    pendingOtps.delete(normalized);
    return res.status(400).json({ error: 'انتهت صلاحية رمز التحقق، أعد المحاولة' });
  }

  pendingOtps.delete(normalized);
  const carrier = detectSudanCarrier(normalized);
  const user = store.upsertUser({
    phone: normalized,
    name: name?.trim() || undefined,
    city: city?.trim() || undefined,
    carrier
  });

  res.json({ ok: true, user });
});

app.get('/api/bootstrap/:userId', (req, res) => {
  const { userId } = req.params;
  const currentUser = store.findUserById(userId);
  if (!currentUser) {
    return res.status(404).json({ error: 'المستخدم غير موجود' });
  }

  const contacts = store
    .getAllUsers()
    .filter((u) => u.id !== userId)
    .map((u) => ({
      ...u,
      online: onlineUsers.has(u.id) || Boolean(u.isBot)
    }));

  const groups = store.getGroupsForUser(userId);

  // Build chat summaries with last message & unread count
  const chats = [];

  for (const contact of contacts) {
    const chatId = store.getDirectChatId(userId, contact.id);
    const msgs = store.getMessagesForChat(chatId, 100);
    const lastMessage = msgs[msgs.length - 1] || null;
    const unreadCount = msgs.filter(
      (m) => m.senderId !== userId && (!m.readBy || !m.readBy.includes(userId))
    ).length;

    chats.push({
      chatId,
      chatType: 'direct',
      title: contact.name,
      subtitle: contact.city ? `${contact.city} • ${contact.phone}` : contact.phone,
      avatarColor: contact.avatarColor,
      online: contact.online,
      lastSeen: contact.lastSeen,
      peerId: contact.id,
      lastMessage,
      unreadCount
    });
  }

  for (const group of groups) {
    const msgs = store.getMessagesForChat(group.id, 100);
    const lastMessage = msgs[msgs.length - 1] || null;
    const unreadCount = msgs.filter(
      (m) => m.senderId !== userId && (!m.readBy || !m.readBy.includes(userId))
    ).length;

    chats.push({
      chatId: group.id,
      chatType: 'group',
      title: group.name,
      subtitle: `${group.members.length} أعضاء`,
      avatarColor: group.avatarColor,
      members: group.members,
      description: group.description,
      lastMessage,
      unreadCount
    });
  }

  chats.sort((a, b) => {
    const ta = a.lastMessage?.timestamp || 0;
    const tb = b.lastMessage?.timestamp || 0;
    return tb - ta;
  });

  res.json({
    user: currentUser,
    contacts,
    groups,
    chats
  });
});

app.get('/api/messages/:chatId', (req, res) => {
  const { chatId } = req.params;
  const messages = store.getMessagesForChat(chatId, 200);
  res.json({ messages });
});

app.post('/api/groups', (req, res) => {
  const { name, description, creatorId, memberIds } = req.body;
  if (!name || !creatorId) {
    return res.status(400).json({ error: 'اسم المجموعة مطلوب' });
  }
  const group = store.createGroup({
    name: name.trim(),
    description: description?.trim(),
    creatorId,
    memberIds
  });

  // Notify all online members
  for (const memberId of group.members) {
    emitToUser(memberId, 'group:created', { group });
  }

  res.json({ ok: true, group });
});

app.put('/api/profile/:userId', (req, res) => {
  const { userId } = req.params;
  const existing = store.findUserById(userId);
  if (!existing) {
    return res.status(404).json({ error: 'المستخدم غير موجود' });
  }
  const updated = store.upsertUser({
    phone: existing.phone,
    name: req.body.name?.trim() || existing.name,
    city: req.body.city?.trim() || existing.city,
    about: req.body.about?.trim() || existing.about
  });
  res.json({ ok: true, user: updated });
});

function emitToUser(userId, event, payload) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return false;
  for (const sid of sockets) {
    io.to(sid).emit(event, payload);
  }
  return sockets.size > 0;
}

// --- Sudanese Bot Auto-Responder for solo testing ---
const SUDAN_REPLIES = [
  'أهلين وسهلين! كيف أخبارك اليوم؟ 🇸🇩',
  'والله تمام الحمد لله، أمورنا طيبة. إنت كيفك؟',
  'حبابك يا زول! الشبكة اليوم ما شاء الله سريعة هنا.',
  'تم استلام رسالتك، أبشر بالخير إن شاء الله ✨',
  'مافي مشكلة، بنتواصل بعد شوية إن شاء الله.',
  'جميل جداً! تطبيق مرحب ده فعلاً مريح وخفيف على البيانات.'
];

function triggerBotReplyIfNeeded(message, senderId) {
  if (message.chatType !== 'direct' || !message.recipientId) return;
  const peer = store.findUserById(message.recipientId);
  if (!peer || !peer.isBot) return;

  // Simulate typing indicator then reply
  setTimeout(() => {
    emitToUser(senderId, 'typing:start', {
      chatId: message.chatId,
      userId: peer.id,
      userName: peer.name
    });
  }, 500);

  setTimeout(() => {
    emitToUser(senderId, 'typing:stop', {
      chatId: message.chatId,
      userId: peer.id
    });

    let replyText = SUDAN_REPLIES[Math.floor(Math.random() * SUDAN_REPLIES.length)];
    if (message.type === 'audio') {
      replyText = 'سمعت رسالتك الصوتية، الصوت واضح جداً ما شاء الله! 🎙️';
    } else if (message.type === 'image') {
      replyText = 'صورة جميلة! شكراً على المشاركة 📸';
    } else if (message.content && message.content.includes('سلام')) {
      replyText = 'وعليكم السلام ورحمة الله وبركاته! حبابك عشرة 🇸🇩';
    }

    const botMsg = store.addMessage({
      chatId: message.chatId,
      chatType: 'direct',
      senderId: peer.id,
      senderName: peer.name,
      recipientId: senderId,
      type: 'text',
      content: replyText,
      status: 'delivered'
    });

    emitToUser(senderId, 'message:new', botMsg);
  }, 1600);
}

// --- Socket.IO Real-Time Layer ---
io.on('connection', (socket) => {
  let currentUserId = null;

  socket.on('auth:request_otp', async ({ phone }, ack) => {
    const normalized = normalizeSudanPhone(phone);
    if (!normalized) {
      return ack?.({
        ok: false,
        error: 'يرجى إدخال رقم هاتف سوداني صحيح (مثال: 0912345678 أو 249912345678+)'
      });
    }
    const otp = String(Math.floor(1000 + Math.random() * 9000));
    pendingOtps.set(normalized, { otp, expiresAt: Date.now() + 5 * 60 * 1000 });
    const existing = store.findUserByPhone(normalized);
    const carrier = detectSudanCarrier(normalized);
    const waResult = await sendWhatsAppOtp(normalized, otp);
    ack?.({
      ok: true,
      phone: normalized,
      carrier,
      isExistingUser: Boolean(existing),
      existingName: existing?.name || null,
      existingCity: existing?.city || null,
      whatsappSent: waResult.sent,
      demoOtp: waResult.sent ? null : otp
    });
  });

  socket.on('auth:verify_otp', ({ phone, otp, name, city }, ack) => {
    const normalized = normalizeSudanPhone(phone);
    if (!normalized) return ack?.({ ok: false, error: 'رقم الهاتف غير صالح' });
    const record = pendingOtps.get(normalized);
    const isWhatsAppConfigured = Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
    const isDemoBypass = !isWhatsAppConfigured && String(otp).trim() === '1234';
    if ((!record || record.otp !== String(otp).trim()) && !isDemoBypass) {
      return ack?.({ ok: false, error: 'رمز التحقق غير صحيح أو منتهي الصلاحية' });
    }
    if (record && record.expiresAt < Date.now()) {
      pendingOtps.delete(normalized);
      return ack?.({ ok: false, error: 'انتهت صلاحية رمز التحقق، أعد المحاولة' });
    }
    pendingOtps.delete(normalized);
    const carrier = detectSudanCarrier(normalized);
    const user = store.upsertUser({
      phone: normalized,
      name: name?.trim() || undefined,
      city: city?.trim() || undefined,
      carrier
    });
    ack?.({ ok: true, user });
  });

  socket.on('group:create', ({ name, description, creatorId, memberIds }, ack) => {
    if (!name || !creatorId) return ack?.({ ok: false, error: 'اسم المجموعة مطلوب' });
    const group = store.createGroup({
      name: name.trim(),
      description: description?.trim(),
      creatorId,
      memberIds
    });
    for (const memberId of group.members) {
      emitToUser(memberId, 'group:created', { group });
    }
    ack?.({ ok: true, group });
  });

  socket.on('profile:update', ({ userId, name, city, about }, ack) => {
    const existing = store.findUserById(userId);
    if (!existing) return ack?.({ ok: false, error: 'المستخدم غير موجود' });
    const updated = store.upsertUser({
      phone: existing.phone,
      name: name?.trim() || existing.name,
      city: city?.trim() || existing.city,
      about: about?.trim() || existing.about
    });
    ack?.({ ok: true, user: updated });
  });

  socket.on('auth:register', ({ userId }) => {
    if (!userId) return;
    currentUserId = userId;
    if (!onlineUsers.has(userId)) {
      onlineUsers.set(userId, new Set());
    }
    onlineUsers.get(userId).add(socket.id);
    store.updateLastSeen(userId);
    io.emit('user:status', { userId, online: true, lastSeen: Date.now() });
  });

  socket.on('message:send', (payload, ack) => {
    const sender = store.findUserById(payload.senderId);
    if (!sender) return;

    let status = 'sent';
    if (payload.chatType === 'direct' && payload.recipientId) {
      const peer = store.findUserById(payload.recipientId);
      if (onlineUsers.has(payload.recipientId) || peer?.isBot) {
        status = 'delivered';
      }
    } else if (payload.chatType === 'group') {
      status = 'delivered';
    }

    const saved = store.addMessage({
      chatId: payload.chatId,
      chatType: payload.chatType,
      senderId: payload.senderId,
      senderName: sender.name,
      recipientId: payload.recipientId || null,
      type: payload.type || 'text',
      content: payload.content,
      audioDuration: payload.audioDuration || null,
      replyTo: payload.replyTo || null,
      status
    });

    if (typeof ack === 'function') {
      ack({ ok: true, message: saved });
    }

    // Emit to all sockets of sender (multi-tab sync) except current socket
    const senderSockets = onlineUsers.get(payload.senderId);
    if (senderSockets) {
      for (const sid of senderSockets) {
        if (sid !== socket.id) {
          io.to(sid).emit('message:new', saved);
        }
      }
    }

    if (payload.chatType === 'direct' && payload.recipientId) {
      emitToUser(payload.recipientId, 'message:new', saved);
      triggerBotReplyIfNeeded(saved, payload.senderId);
    } else if (payload.chatType === 'group') {
      const group = store.getGroupById(payload.chatId);
      if (group) {
        for (const memberId of group.members) {
          if (memberId !== payload.senderId) {
            emitToUser(memberId, 'message:new', saved);
          }
        }
      }
    }
  });

  socket.on('message:read', ({ chatId, userId, peerId }) => {
    const updatedIds = store.markChatAsRead(chatId, userId);
    if (updatedIds.length > 0 && peerId) {
      emitToUser(peerId, 'message:read_ack', { chatId, messageIds: updatedIds, readerId: userId });
    }
  });

  socket.on('typing:start', ({ chatId, chatType, userId, userName, recipientId }) => {
    if (chatType === 'direct' && recipientId) {
      emitToUser(recipientId, 'typing:start', { chatId, userId, userName });
    } else if (chatType === 'group') {
      const group = store.getGroupById(chatId);
      if (group) {
        for (const memberId of group.members) {
          if (memberId !== userId) {
            emitToUser(memberId, 'typing:start', { chatId, userId, userName });
          }
        }
      }
    }
  });

  socket.on('typing:stop', ({ chatId, chatType, userId, recipientId }) => {
    if (chatType === 'direct' && recipientId) {
      emitToUser(recipientId, 'typing:stop', { chatId, userId });
    } else if (chatType === 'group') {
      const group = store.getGroupById(chatId);
      if (group) {
        for (const memberId of group.members) {
          if (memberId !== userId) {
            emitToUser(memberId, 'typing:stop', { chatId, userId });
          }
        }
      }
    }
  });

  // --- WebRTC Signaling for Audio & Video Calls ---
  socket.on('call:offer', ({ toUserId, fromUser, offer, callType }) => {
    const delivered = emitToUser(toUserId, 'call:incoming', {
      fromUser,
      offer,
      callType
    });
    if (!delivered) {
      socket.emit('call:unavailable', { toUserId });
    }
  });

  socket.on('call:answer', ({ toUserId, answer }) => {
    emitToUser(toUserId, 'call:answered', { answer });
  });

  socket.on('call:ice-candidate', ({ toUserId, candidate }) => {
    emitToUser(toUserId, 'call:ice-candidate', { candidate });
  });

  socket.on('call:reject', ({ toUserId }) => {
    emitToUser(toUserId, 'call:rejected', {});
  });

  socket.on('call:hangup', ({ toUserId }) => {
    emitToUser(toUserId, 'call:ended', {});
  });

  socket.on('disconnect', () => {
    if (currentUserId && onlineUsers.has(currentUserId)) {
      const set = onlineUsers.get(currentUserId);
      set.delete(socket.id);
      if (set.size === 0) {
        onlineUsers.delete(currentUserId);
        store.updateLastSeen(currentUserId);
        io.emit('user:status', {
          userId: currentUserId,
          online: false,
          lastSeen: Date.now()
        });
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Marhab Sudan Chat running at http://localhost:${PORT}`);
});
