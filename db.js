const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'orbit.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, originalHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      avatar_color TEXT NOT NULL DEFAULT '#2563eb',
      cover_color TEXT NOT NULL DEFAULT 'linear-gradient(135deg, #2563eb 0%, #4f46e5 55%, #0ea5e9 100%)',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS likes (
      user_id INTEGER NOT NULL,
      post_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS followers (
      follower_id INTEGER NOT NULL,
      following_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (follower_id, following_id),
      CHECK (follower_id != following_id),
      FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_posts_user_id ON posts(user_id);
    CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_comments_post_id ON comments(post_id);
    CREATE INDEX IF NOT EXISTS idx_likes_post_id ON likes(post_id);
    CREATE INDEX IF NOT EXISTS idx_followers_following_id ON followers(following_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  `);

  seedIfEmpty();
}

function seedIfEmpty() {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (countRow.count > 0) return;

  const insertUser = db.prepare(`
    INSERT INTO users (username, email, password_hash, display_name, bio, location, website, avatar_color, cover_color, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const demoPass = hashPassword('password123');
  const now = Date.now();
  const hoursAgo = (h) => new Date(now - h * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const daysAgo = (d) => new Date(now - d * 24 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);

  const users = [
    [
      'maya',
      'maya@orbit.app',
      demoPass,
      'Maya Lin',
      'Product designer & frontend tinkerer. Obsessed with crisp typography, calm interfaces, and pour-over coffee.',
      'San Francisco, CA',
      'https://mayalin.design',
      '#2563eb',
      'linear-gradient(135deg, #1d4ed8 0%, #4f46e5 55%, #06b6d4 100%)',
      daysAgo(142),
    ],
    [
      'arjun',
      'arjun@orbit.app',
      demoPass,
      'Arjun Mehta',
      'Full-stack engineer building fast web apps with Node.js & SQLite. Runner on weekends.',
      'Bengaluru, IN',
      'https://arjunmehta.dev',
      '#0f766e',
      'linear-gradient(135deg, #0f766e 0%, #0ea5e9 60%, #38bdf8 100%)',
      daysAgo(118),
    ],
    [
      'claire',
      'claire@orbit.app',
      demoPass,
      'Claire Moreau',
      'Photographer & travel writer capturing quiet city mornings and coastal architecture.',
      'Lyon, FR',
      'https://clairemoreau.photo',
      '#db2777',
      'linear-gradient(135deg, #be185d 0%, #e11d48 50%, #f97316 100%)',
      daysAgo(94),
    ],
    [
      'devon',
      'devon@orbit.app',
      demoPass,
      'Devon Brooks',
      'Indie game developer & shader nerd. Currently prototyping a cozy rooftop city builder.',
      'Toronto, CA',
      'https://devonmakes.games',
      '#7c3aed',
      'linear-gradient(135deg, #6d28d9 0%, #9333ea 50%, #ec4899 100%)',
      daysAgo(67),
    ],
    [
      'sofia',
      'sofia@orbit.app',
      demoPass,
      'Sofia Alvarez',
      'Data journalist exploring climate, transit, and urban spaces. Always reading something weird.',
      'Madrid, ES',
      '',
      '#ea580c',
      'linear-gradient(135deg, #c2410c 0%, #ea580c 55%, #facc15 100%)',
      daysAgo(41),
    ],
  ];

  const userIds = users.map((u) => Number(insertUser.run(...u).lastInsertRowid));
  const [maya, arjun, claire, devon, sofia] = userIds;

  const insertPost = db.prepare(`
    INSERT INTO posts (user_id, content, image_url, created_at)
    VALUES (?, ?, ?, ?)
  `);

  const posts = [
    [
      maya,
      'Small UI tip that never fails: remove half the borders, bump the whitespace by 20%, and align your baseline grid. Suddenly every screen feels calm and intentional.',
      '',
      hoursAgo(2),
    ],
    [
      arjun,
      'Migrated a weekend project to built-in SQLite in Node. Zero external DB container, single file backup, and sub-millisecond reads for 50k rows. Sometimes boring tech really wins.',
      '',
      hoursAgo(5),
    ],
    [
      claire,
      'Caught the bakery on Rue Mercière opening at 6:15 AM before the rain started. Warm streetlights bouncing off wet cobblestones is still my favorite palette.',
      '',
      hoursAgo(9),
    ],
    [
      devon,
      'Spent three hours tweaking a stylized cloud shader until it finally looked painted instead of procedural. Best feeling in game dev is when the math disappears behind the vibe.',
      '',
      hoursAgo(14),
    ],
    [
      sofia,
      'Just mapped 120 years of tram network changes across three European cities. Every neighborhood that kept walkable streets ended up with the highest small-business resilience.',
      '',
      hoursAgo(21),
    ],
    [
      maya,
      'Hot take: a fast, readable light mode with warm neutral surfaces beats a muddy dark mode 9 times out of 10 during daytime work.',
      '',
      hoursAgo(34),
    ],
    [
      arjun,
      'What is one developer habit that saved you the most time this year? For me: writing small API smoke tests before touching the UI.',
      '',
      hoursAgo(46),
    ],
  ];

  const postIds = posts.map((p) => Number(insertPost.run(...p).lastInsertRowid));

  const insertComment = db.prepare(`
    INSERT INTO comments (post_id, user_id, content, created_at)
    VALUES (?, ?, ?, ?)
  `);

  insertComment.run(postIds[0], arjun, 'Adding generous padding alone solved like 70% of my dashboard clutter.', hoursAgo(1.5));
  insertComment.run(postIds[0], claire, 'Yes! Negative space is doing just as much work as typography.', hoursAgo(1));
  insertComment.run(postIds[1], devon, 'SQLite is unbeatable for indie tools and prototypes. WAL mode makes it fly.', hoursAgo(4));
  insertComment.run(postIds[1], sofia, 'Do you version your schema migrations in plain SQL files?', hoursAgo(3));
  insertComment.run(postIds[2], maya, 'Can practically smell the croissants from here.', hoursAgo(7));
  insertComment.run(postIds[3], maya, 'Please share a clip once the lighting pass is done!', hoursAgo(12));
  insertComment.run(postIds[4], arjun, 'Would love to read that piece when it publishes!', hoursAgo(18));
  insertComment.run(postIds[6], devon, 'Keeping a short scratchpad of reproduction steps before debugging. Saves hours.', hoursAgo(40));

  const insertLike = db.prepare('INSERT OR IGNORE INTO likes (user_id, post_id) VALUES (?, ?)');
  [
    [arjun, postIds[0]],
    [claire, postIds[0]],
    [devon, postIds[0]],
    [sofia, postIds[0]],
    [maya, postIds[1]],
    [devon, postIds[1]],
    [sofia, postIds[1]],
    [maya, postIds[2]],
    [arjun, postIds[2]],
    [sofia, postIds[2]],
    [maya, postIds[3]],
    [claire, postIds[3]],
    [arjun, postIds[4]],
    [claire, postIds[4]],
    [maya, postIds[4]],
    [claire, postIds[5]],
    [devon, postIds[5]],
    [devon, postIds[6]],
    [sofia, postIds[6]],
  ].forEach(([u, p]) => insertLike.run(u, p));

  const insertFollow = db.prepare('INSERT OR IGNORE INTO followers (follower_id, following_id) VALUES (?, ?)');
  [
    [maya, arjun],
    [maya, claire],
    [maya, sofia],
    [arjun, maya],
    [arjun, devon],
    [claire, maya],
    [claire, sofia],
    [devon, maya],
    [devon, arjun],
    [sofia, claire],
    [sofia, arjun],
  ].forEach(([a, b]) => insertFollow.run(a, b));
}

module.exports = {
  db,
  initDatabase,
  hashPassword,
  verifyPassword,
};
