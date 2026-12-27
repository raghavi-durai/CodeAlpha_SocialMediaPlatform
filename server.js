const express = require('express');
const crypto = require('node:crypto');
const path = require('node:path');
const { db, initDatabase, hashPassword, verifyPassword } = require('./db');

initDatabase();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SESSION_COOKIE = 'orbit_session';
const SESSION_DAYS = 14;

const AVATAR_COLORS = [
  '#2563eb',
  '#0f766e',
  '#db2777',
  '#7c3aed',
  '#ea580c',
  '#0284c7',
  '#16a34a',
  '#4f46e5',
];

const COVER_COLORS = [
  'linear-gradient(135deg, #1d4ed8 0%, #4f46e5 55%, #06b6d4 100%)',
  'linear-gradient(135deg, #0f766e 0%, #0ea5e9 60%, #38bdf8 100%)',
  'linear-gradient(135deg, #be185d 0%, #e11d48 50%, #f97316 100%)',
  'linear-gradient(135deg, #6d28d9 0%, #9333ea 50%, #ec4899 100%)',
  'linear-gradient(135deg, #c2410c 0%, #ea580c 55%, #facc15 100%)',
];

app.use(express.json({ limit: '1mb' }));

// Parse cookies without external middleware
function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getSessionToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || null;
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    expiresAt
  );

  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 24 * 3600}`
  );
  return token;
}

function clearSession(req, res) {
  const token = getSessionToken(req);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
  );
}

function sanitizeUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function formatUserRow(row, currentUserId = null) {
  if (!row) return null;
  const followersCount = db
    .prepare('SELECT COUNT(*) AS count FROM followers WHERE following_id = ?')
    .get(row.id).count;
  const followingCount = db
    .prepare('SELECT COUNT(*) AS count FROM followers WHERE follower_id = ?')
    .get(row.id).count;
  const postsCount = db
    .prepare('SELECT COUNT(*) AS count FROM posts WHERE user_id = ?')
    .get(row.id).count;
  let isFollowing = false;
  if (currentUserId && currentUserId !== row.id) {
    const rel = db
      .prepare('SELECT 1 FROM followers WHERE follower_id = ? AND following_id = ?')
      .get(currentUserId, row.id);
    isFollowing = Boolean(rel);
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    location: row.location,
    website: row.website,
    avatarColor: row.avatar_color,
    coverColor: row.cover_color,
    createdAt: row.created_at,
    followersCount,
    followingCount,
    postsCount,
    isFollowing,
  };
}

function formatPostRow(row, currentUserId = null) {
  return {
    id: row.id,
    userId: row.user_id,
    content: row.content,
    imageUrl: row.image_url,
    createdAt: row.created_at,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarColor: row.avatar_color,
    },
    likesCount: row.likes_count,
    commentsCount: row.comments_count,
    likedByMe: currentUserId ? Boolean(row.liked_by_me) : false,
  };
}

// Attach current user if logged in
app.use((req, _res, next) => {
  const token = getSessionToken(req);
  req.user = null;
  if (token) {
    const row = db
      .prepare(`
        SELECT u.*
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ? AND s.expires_at > datetime('now')
      `)
      .get(token);
    if (row) {
      req.user = row;
    }
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  next();
}

// --- Health & Stats ---
app.get('/api/stats', (_req, res) => {
  const users = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  const posts = db.prepare('SELECT COUNT(*) AS count FROM posts').get().count;
  const comments = db.prepare('SELECT COUNT(*) AS count FROM comments').get().count;
  const likes = db.prepare('SELECT COUNT(*) AS count FROM likes').get().count;
  res.json({ users, posts, comments, likes });
});

// --- Auth Routes ---
app.get('/api/auth/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: formatUserRow(req.user, req.user.id) });
});

app.post('/api/auth/register', (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const email = String(req.body.email || '').trim().toLowerCase();
  const displayName = String(req.body.displayName || '').trim();
  const password = String(req.body.password || '');

  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    return res.status(400).json({
      error: 'Username must be 3–24 characters using lowercase letters, numbers, or underscores.',
    });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (displayName.length < 2 || displayName.length > 40) {
    return res.status(400).json({ error: 'Display name must be 2–40 characters.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
    .get(username, email);
  if (existing) {
    return res.status(409).json({ error: 'An account with that username or email already exists.' });
  }

  const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const coverColor = COVER_COLORS[Math.floor(Math.random() * COVER_COLORS.length)];
  const passwordHash = hashPassword(password);

  const result = db
    .prepare(`
      INSERT INTO users (username, email, password_hash, display_name, avatar_color, cover_color)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(username, email, passwordHash, displayName, avatarColor, coverColor);

  const userId = Number(result.lastInsertRowid);
  const token = createSession(res, userId);
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  res.status(201).json({ user: formatUserRow(userRow, userId), token });
});

app.post('/api/auth/login', (req, res) => {
  const identifier = String(req.body.identifier || req.body.email || req.body.username || '')
    .trim()
    .toLowerCase();
  const password = String(req.body.password || '');

  if (!identifier || !password) {
    return res.status(400).json({ error: 'Please enter your username/email and password.' });
  }

  const userRow = db
    .prepare('SELECT * FROM users WHERE username = ? OR email = ?')
    .get(identifier, identifier);

  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials. Please check and try again.' });
  }

  const token = createSession(res, userRow.id);
  res.json({ user: formatUserRow(userRow, userRow.id), token });
});

app.post('/api/auth/logout', (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

// --- Users & Profiles ---
app.get('/api/users', (req, res) => {
  const q = String(req.query.q || '').trim();
  const suggest = req.query.suggest === 'true';
  const currentUserId = req.user ? req.user.id : null;

  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = db
      .prepare(`
        SELECT * FROM users
        WHERE username LIKE ? OR display_name LIKE ? OR bio LIKE ?
        ORDER BY created_at DESC
        LIMIT 30
      `)
      .all(like, like, like);
  } else if (suggest && currentUserId) {
    rows = db
      .prepare(`
        SELECT u.*
        FROM users u
        WHERE u.id != ?
          AND NOT EXISTS (
            SELECT 1 FROM followers f
            WHERE f.follower_id = ? AND f.following_id = u.id
          )
        ORDER BY (SELECT COUNT(*) FROM followers f2 WHERE f2.following_id = u.id) DESC, u.id ASC
        LIMIT 5
      `)
      .all(currentUserId, currentUserId);
  } else {
    rows = db
      .prepare(`
        SELECT u.*
        FROM users u
        ORDER BY (SELECT COUNT(*) FROM followers f WHERE f.following_id = u.id) DESC, u.id ASC
        LIMIT 30
      `)
      .all();
  }

  res.json({ users: rows.map((r) => formatUserRow(r, currentUserId)) });
});

app.patch('/api/users/me', requireAuth, (req, res) => {
  const displayName = String(req.body.displayName ?? req.user.display_name).trim();
  const bio = String(req.body.bio ?? req.user.bio).trim();
  const location = String(req.body.location ?? req.user.location).trim();
  const websiteRaw = req.body.website ?? req.user.website;
  const website = websiteRaw ? sanitizeUrl(websiteRaw) : '';
  const avatarColor = String(req.body.avatarColor ?? req.user.avatar_color).trim();

  if (displayName.length < 2 || displayName.length > 40) {
    return res.status(400).json({ error: 'Display name must be 2–40 characters.' });
  }
  if (bio.length > 180) {
    return res.status(400).json({ error: 'Bio must be 180 characters or fewer.' });
  }
  if (location.length > 60) {
    return res.status(400).json({ error: 'Location must be 60 characters or fewer.' });
  }
  if (String(websiteRaw || '').trim() && !website) {
    return res.status(400).json({ error: 'Website must start with http:// or https://.' });
  }
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(avatarColor) ? avatarColor : req.user.avatar_color;

  db.prepare(`
    UPDATE users
    SET display_name = ?, bio = ?, location = ?, website = ?, avatar_color = ?
    WHERE id = ?
  `).run(displayName, bio, location, website, safeColor, req.user.id);

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: formatUserRow(updated, req.user.id) });
});

app.get('/api/users/:username', (req, res) => {
  const username = String(req.params.username || '').trim();
  const userRow = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!userRow) {
    return res.status(404).json({ error: 'User not found.' });
  }
  const currentUserId = req.user ? req.user.id : null;
  res.json({ user: formatUserRow(userRow, currentUserId) });
});

app.get('/api/users/:username/followers', (req, res) => {
  const userRow = db.prepare('SELECT id FROM users WHERE username = ?').get(req.params.username);
  if (!userRow) return res.status(404).json({ error: 'User not found.' });

  const currentUserId = req.user ? req.user.id : null;
  const rows = db
    .prepare(`
      SELECT u.*
      FROM followers f
      JOIN users u ON u.id = f.follower_id
      WHERE f.following_id = ?
      ORDER BY f.created_at DESC
    `)
    .all(userRow.id);

  res.json({ users: rows.map((r) => formatUserRow(r, currentUserId)) });
});

app.get('/api/users/:username/following', (req, res) => {
  const userRow = db.prepare('SELECT id FROM users WHERE username = ?').get(req.params.username);
  if (!userRow) return res.status(404).json({ error: 'User not found.' });

  const currentUserId = req.user ? req.user.id : null;
  const rows = db
    .prepare(`
      SELECT u.*
      FROM followers f
      JOIN users u ON u.id = f.following_id
      WHERE f.follower_id = ?
      ORDER BY f.created_at DESC
    `)
    .all(userRow.id);

  res.json({ users: rows.map((r) => formatUserRow(r, currentUserId)) });
});

app.post('/api/users/:id/follow', requireAuth, (req, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({ error: 'Invalid user ID.' });
  }
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'You cannot follow yourself.' });
  }

  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
  if (!target) {
    return res.status(404).json({ error: 'User not found.' });
  }

  const existing = db
    .prepare('SELECT 1 FROM followers WHERE follower_id = ? AND following_id = ?')
    .get(req.user.id, targetId);

  let isFollowing;
  if (existing) {
    db.prepare('DELETE FROM followers WHERE follower_id = ? AND following_id = ?').run(
      req.user.id,
      targetId
    );
    isFollowing = false;
  } else {
    db.prepare('INSERT INTO followers (follower_id, following_id) VALUES (?, ?)').run(
      req.user.id,
      targetId
    );
    isFollowing = true;
  }

  const followersCount = db
    .prepare('SELECT COUNT(*) AS count FROM followers WHERE following_id = ?')
    .get(targetId).count;

  res.json({ isFollowing, followersCount });
});

// --- Posts ---
app.get('/api/posts', (req, res) => {
  const feed = String(req.query.feed || 'for-you');
  const q = String(req.query.q || '').trim();
  const username = String(req.query.username || '').trim();
  const currentUserId = req.user ? req.user.id : null;
  const uidParam = currentUserId || -1;

  const baseSelect = `
    SELECT
      p.id, p.user_id, p.content, p.image_url, p.created_at,
      u.username, u.display_name, u.avatar_color,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      EXISTS(SELECT 1 FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked_by_me
    FROM posts p
    JOIN users u ON u.id = p.user_id
  `;

  const conditions = [];
  const params = [uidParam];

  if (username) {
    conditions.push('u.username = ?');
    params.push(username);
  } else if (feed === 'following') {
    if (!currentUserId) {
      return res.json({ posts: [] });
    }
    conditions.push(`(p.user_id = ? OR EXISTS(
      SELECT 1 FROM followers f WHERE f.follower_id = ? AND f.following_id = p.user_id
    ))`);
    params.push(currentUserId, currentUserId);
  }

  if (q) {
    conditions.push('(p.content LIKE ? OR u.username LIKE ? OR u.display_name LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`${baseSelect} ${whereClause} ORDER BY p.created_at DESC, p.id DESC LIMIT 60`)
    .all(...params);

  res.json({ posts: rows.map((r) => formatPostRow(r, currentUserId)) });
});

app.post('/api/posts', requireAuth, (req, res) => {
  const content = String(req.body.content || '').trim();
  const imageUrlRaw = req.body.imageUrl || '';
  const imageUrl = imageUrlRaw ? sanitizeUrl(imageUrlRaw) : '';

  if (!content) {
    return res.status(400).json({ error: 'Post content cannot be empty.' });
  }
  if (content.length > 500) {
    return res.status(400).json({ error: 'Post content must be 500 characters or fewer.' });
  }
  if (String(imageUrlRaw).trim() && !imageUrl) {
    return res.status(400).json({ error: 'Image URL must start with http:// or https://.' });
  }

  const result = db
    .prepare('INSERT INTO posts (user_id, content, image_url) VALUES (?, ?, ?)')
    .run(req.user.id, content, imageUrl);

  const postId = Number(result.lastInsertRowid);
  const row = db
    .prepare(`
      SELECT
        p.id, p.user_id, p.content, p.image_url, p.created_at,
        u.username, u.display_name, u.avatar_color,
        0 AS likes_count,
        0 AS comments_count,
        0 AS liked_by_me
      FROM posts p
      JOIN users u ON u.id = p.user_id
      WHERE p.id = ?
    `)
    .get(postId);

  res.status(201).json({ post: formatPostRow(row, req.user.id) });
});

app.delete('/api/posts/:id', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (post.user_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only delete your own posts.' });
  }

  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  res.json({ ok: true });
});

app.post('/api/posts/:id/like', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const existing = db
    .prepare('SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?')
    .get(req.user.id, postId);

  let likedByMe;
  if (existing) {
    db.prepare('DELETE FROM likes WHERE user_id = ? AND post_id = ?').run(req.user.id, postId);
    likedByMe = false;
  } else {
    db.prepare('INSERT INTO likes (user_id, post_id) VALUES (?, ?)').run(req.user.id, postId);
    likedByMe = true;
  }

  const likesCount = db.prepare('SELECT COUNT(*) AS count FROM likes WHERE post_id = ?').get(postId).count;
  res.json({ likedByMe, likesCount });
});

// --- Comments ---
app.get('/api/posts/:id/comments', (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const rows = db
    .prepare(`
      SELECT
        c.id, c.post_id, c.user_id, c.content, c.created_at,
        u.username, u.display_name, u.avatar_color
      FROM comments c
      JOIN users u ON u.id = c.user_id
      WHERE c.post_id = ?
      ORDER BY c.created_at ASC, c.id ASC
    `)
    .all(postId);

  res.json({
    comments: rows.map((r) => ({
      id: r.id,
      postId: r.post_id,
      userId: r.user_id,
      content: r.content,
      createdAt: r.created_at,
      author: {
        id: r.user_id,
        username: r.username,
        displayName: r.display_name,
        avatarColor: r.avatar_color,
      },
    })),
  });
});

app.post('/api/posts/:id/comments', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const content = String(req.body.content || '').trim();

  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (!content) return res.status(400).json({ error: 'Comment cannot be empty.' });
  if (content.length > 300) {
    return res.status(400).json({ error: 'Comment must be 300 characters or fewer.' });
  }

  const result = db
    .prepare('INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)')
    .run(postId, req.user.id, content);

  const commentId = Number(result.lastInsertRowid);
  const row = db
    .prepare(`
      SELECT
        c.id, c.post_id, c.user_id, c.content, c.created_at,
        u.username, u.display_name, u.avatar_color
      FROM comments c
      JOIN users u ON u.id = c.user_id
      WHERE c.id = ?
    `)
    .get(commentId);

  const commentsCount = db
    .prepare('SELECT COUNT(*) AS count FROM comments WHERE post_id = ?')
    .get(postId).count;

  res.status(201).json({
    comment: {
      id: row.id,
      postId: row.post_id,
      userId: row.user_id,
      content: row.content,
      createdAt: row.created_at,
      author: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        avatarColor: row.avatar_color,
      },
    },
    commentsCount,
  });
});

app.delete('/api/comments/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  const comment = db
    .prepare('SELECT id, user_id, post_id FROM comments WHERE id = ?')
    .get(commentId);
  if (!comment) return res.status(404).json({ error: 'Comment not found.' });
  if (comment.user_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only delete your own comments.' });
  }

  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
  const commentsCount = db
    .prepare('SELECT COUNT(*) AS count FROM comments WHERE post_id = ?')
    .get(comment.post_id).count;
  res.json({ ok: true, commentsCount });
});

// Unknown API routes return JSON 404
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Static frontend
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));

// SPA fallback
app.use((_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Orbit social media platform running at http://localhost:${PORT}`);
});
