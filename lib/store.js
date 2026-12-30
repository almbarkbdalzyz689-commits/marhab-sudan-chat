const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

// Default Sudanese demo users so new users have an immediate, authentic experience
const SEED_USERS = [
  {
    id: 'user_ahmed',
    phone: '+249912345678',
    name: 'أحمد الفاتح',
    city: 'الخرطوم',
    carrier: 'زين',
    about: 'متواجد على مرحب 🇸🇩',
    avatarColor: '#0B5D4B',
    isBot: true,
    lastSeen: Date.now()
  },
  {
    id: 'user_fatima',
    phone: '+249923456789',
    name: 'فاطمة محمد',
    city: 'أم درمان',
    carrier: 'إم تي إن',
    about: 'الحمد لله دائماً وأبداً ✨',
    avatarColor: '#C86D3B',
    isBot: true,
    lastSeen: Date.now() - 1000 * 60 * 12
  },
  {
    id: 'user_osman',
    phone: '+249112345678',
    name: 'عثمان ود مدني',
    city: 'ود مدني',
    carrier: 'سوداني',
    about: 'أهلاً بالجميع في ود مدني',
    avatarColor: '#1E6091',
    isBot: true,
    lastSeen: Date.now() - 1000 * 60 * 45
  },
  {
    id: 'user_salma',
    phone: '+249963456789',
    name: 'سلمى النيل',
    city: 'بورتسودان',
    carrier: 'زين',
    about: 'البحر الأحمر ❤️',
    avatarColor: '#8B4513',
    isBot: true,
    lastSeen: Date.now() - 1000 * 60 * 5
  }
];

const SEED_GROUPS = [
  {
    id: 'grp_sudan_community',
    name: 'ملتقى السودانيين 🇸🇩',
    description: 'مجموعة عامة للتواصل والأخبار بين أبناء السودان في الداخل والخارج',
    avatarColor: '#0B5D4B',
    members: ['user_ahmed', 'user_fatima', 'user_osman', 'user_salma'],
    admins: ['user_ahmed'],
    createdAt: Date.now() - 1000 * 60 * 60 * 24
  },
  {
    id: 'grp_tech_sudan',
    name: 'مطورو السودان 💻',
    description: 'نقاشات التقنية، البرمجة، وفرص العمل للمطورين السودانيين',
    avatarColor: '#1E6091',
    members: ['user_ahmed', 'user_osman', 'user_salma'],
    admins: ['user_osman'],
    createdAt: Date.now() - 1000 * 60 * 60 * 12
  }
];

class Store {
  constructor() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    this.data = this._load();
  }

  _load() {
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.messages)) {
          return parsed;
        }
      } catch (err) {
        console.error('Failed to parse db.json, re-initializing:', err.message);
      }
    }

    const initial = {
      users: SEED_USERS,
      groups: SEED_GROUPS,
      messages: [
        {
          id: crypto.randomUUID(),
          chatId: 'grp_sudan_community',
          chatType: 'group',
          senderId: 'user_ahmed',
          senderName: 'أحمد الفاتح',
          type: 'text',
          content: 'مرحباً بكم في تطبيق مرحب! 🇸🇩 مساحة تواصل سريعة وخفيفة لكل السودانيين.',
          timestamp: Date.now() - 1000 * 60 * 30,
          status: 'read',
          readBy: ['user_ahmed', 'user_fatima']
        },
        {
          id: crypto.randomUUID(),
          chatId: 'grp_sudan_community',
          chatType: 'group',
          senderId: 'user_fatima',
          senderName: 'فاطمة محمد',
          type: 'text',
          content: 'حبابكم عشرة! التصميم مريح جداً وسريع حتى مع الشبكة الضعيفة.',
          timestamp: Date.now() - 1000 * 60 * 20,
          status: 'read',
          readBy: ['user_ahmed', 'user_fatima']
        }
      ]
    };
    this._save(initial);
    return initial;
  }

  _save(data = this.data) {
    try {
      fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
      console.error('Error saving db.json:', err.message);
    }
  }

  findUserByPhone(phone) {
    return this.data.users.find((u) => u.phone === phone);
  }

  findUserByEmail(email) {
    if (!email) return null;
    const norm = email.trim().toLowerCase();
    return this.data.users.find((u) => u.email && u.email.toLowerCase() === norm);
  }

  findUserByGoogleId(googleId) {
    if (!googleId) return null;
    return this.data.users.find((u) => u.googleId === googleId);
  }

  findUserById(id) {
    return this.data.users.find((u) => u.id === id);
  }

  getAllUsers() {
    return this.data.users;
  }

  upsertGoogleUser({ googleId, email, name, picture, city }) {
    const normEmail = email ? email.trim().toLowerCase() : null;
    let user = (googleId && this.findUserByGoogleId(googleId)) || (normEmail && this.findUserByEmail(normEmail));

    if (user) {
      if (googleId) user.googleId = googleId;
      if (normEmail) user.email = normEmail;
      if (name) user.name = name;
      if (picture) user.picture = picture;
      if (city) user.city = city;
      user.lastSeen = Date.now();
    } else {
      const colors = ['#0B5D4B', '#C86D3B', '#1E6091', '#7A3E48', '#3D6B35'];
      user = {
        id: 'user_' + crypto.randomUUID().slice(0, 8),
        googleId: googleId || null,
        email: normEmail,
        phone: normEmail || '',
        name: name || (normEmail ? normEmail.split('@')[0] : 'مستخدم مرحب'),
        picture: picture || null,
        city: city || 'الخرطوم',
        carrier: 'Google',
        about: 'متواجد على مرحب 🇸🇩',
        avatarColor: colors[Math.floor(Math.random() * colors.length)],
        isBot: false,
        lastSeen: Date.now()
      };
      this.data.users.push(user);

      const mainGroup = this.data.groups.find((g) => g.id === 'grp_sudan_community');
      if (mainGroup && !mainGroup.members.includes(user.id)) {
        mainGroup.members.push(user.id);
      }

      this.addMessage({
        chatId: this.getDirectChatId(user.id, 'user_ahmed'),
        chatType: 'direct',
        senderId: 'user_ahmed',
        senderName: 'أحمد الفاتح',
        recipientId: user.id,
        type: 'text',
        content: `حبابك يا ${user.name}! نورت تطبيق مرحب 🇸🇩. تم ربط حسابك بنجاح، تقدر ترسل رسائل نصية أو صوتية أو تجرب المكالمات مباشرة.`,
        status: 'delivered'
      });
    }
    this._save();
    return user;
  }

  upsertUser({ phone, name, city, carrier, about }) {
    let user = this.findUserByPhone(phone);
    if (user) {
      if (name) user.name = name;
      if (city) user.city = city;
      if (carrier) user.carrier = carrier;
      if (about) user.about = about;
      user.lastSeen = Date.now();
    } else {
      const colors = ['#0B5D4B', '#C86D3B', '#1E6091', '#7A3E48', '#3D6B35'];
      user = {
        id: 'user_' + crypto.randomUUID().slice(0, 8),
        phone,
        name: name || 'مستخدم جديد',
        city: city || 'الخرطوم',
        carrier: carrier || 'سودان',
        about: about || 'متواجد على مرحب 🇸🇩',
        avatarColor: colors[Math.floor(Math.random() * colors.length)],
        isBot: false,
        lastSeen: Date.now()
      };
      this.data.users.push(user);

      // Automatically add new user to the main Sudan community group
      const mainGroup = this.data.groups.find((g) => g.id === 'grp_sudan_community');
      if (mainGroup && !mainGroup.members.includes(user.id)) {
        mainGroup.members.push(user.id);
      }

      // Add a warm welcome direct message from Ahmed
      this.addMessage({
        chatId: this.getDirectChatId(user.id, 'user_ahmed'),
        chatType: 'direct',
        senderId: 'user_ahmed',
        senderName: 'أحمد الفاتح',
        recipientId: user.id,
        type: 'text',
        content: `حبابك يا ${user.name}! نورت تطبيق مرحب 🇸🇩. تقدر ترسل رسائل نصية أو صوتية أو تجرب المكالمات الصوتية والمرئية مباشرة.`,
        status: 'delivered'
      });
    }
    this._save();
    return user;
  }

  updateLastSeen(userId) {
    const user = this.findUserById(userId);
    if (user) {
      user.lastSeen = Date.now();
      this._save();
    }
  }

  getDirectChatId(userA, userB) {
    return [userA, userB].sort().join('__');
  }

  getGroupsForUser(userId) {
    return this.data.groups.filter((g) => g.members.includes(userId));
  }

  createGroup({ name, description, creatorId, memberIds }) {
    const uniqueMembers = Array.from(new Set([creatorId, ...(memberIds || [])]));
    const colors = ['#0B5D4B', '#C86D3B', '#1E6091', '#6D4C41'];
    const group = {
      id: 'grp_' + crypto.randomUUID().slice(0, 8),
      name,
      description: description || 'مجموعة جديدة على مرحب',
      avatarColor: colors[Math.floor(Math.random() * colors.length)],
      members: uniqueMembers,
      admins: [creatorId],
      createdAt: Date.now()
    };
    this.data.groups.push(group);

    this.addMessage({
      chatId: group.id,
      chatType: 'group',
      senderId: creatorId,
      senderName: this.findUserById(creatorId)?.name || 'مستخدم',
      type: 'system',
      content: `تم إنشاء المجموعة "${name}"`,
      status: 'read'
    });

    this._save();
    return group;
  }

  getGroupById(groupId) {
    return this.data.groups.find((g) => g.id === groupId);
  }

  addMessage(msg) {
    const message = {
      id: msg.id || crypto.randomUUID(),
      chatId: msg.chatId,
      chatType: msg.chatType || 'direct',
      senderId: msg.senderId,
      senderName: msg.senderName,
      recipientId: msg.recipientId || null,
      type: msg.type || 'text', // text | audio | image | system
      content: msg.content,
      audioDuration: msg.audioDuration || null,
      replyTo: msg.replyTo || null,
      timestamp: msg.timestamp || Date.now(),
      status: msg.status || 'sent', // sent | delivered | read
      readBy: msg.readBy || [msg.senderId]
    };
    this.data.messages.push(message);
    this._save();
    return message;
  }

  getMessagesForChat(chatId, limit = 100) {
    const list = this.data.messages.filter((m) => m.chatId === chatId);
    return list.slice(-limit);
  }

  markChatAsRead(chatId, userId) {
    let changed = false;
    const updatedIds = [];
    for (const msg of this.data.messages) {
      if (msg.chatId === chatId && msg.senderId !== userId) {
        if (!msg.readBy) msg.readBy = [];
        if (!msg.readBy.includes(userId)) {
          msg.readBy.push(userId);
          changed = true;
        }
        if (msg.status !== 'read') {
          msg.status = 'read';
          updatedIds.push(msg.id);
          changed = true;
        }
      }
    }
    if (changed) {
      this._save();
    }
    return updatedIds;
  }
}

module.exports = new Store();
