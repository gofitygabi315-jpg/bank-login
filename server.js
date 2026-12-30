const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { pool } = require('./db');

const app = express();
const PORT = Number(process.env.PORT || 4050);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

// Set these in your environment before hosting publicly
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ADMIN_KEY = process.env.ADMIN_KEY || '';

app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return header.split(';').reduce((acc, part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    acc[key] = decodeURIComponent(val);
    return acc;
  }, {});
}

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function attachSession(req, res, next) {
  const cookies = parseCookies(req);
  req.session = verifyToken(cookies.cf_session);
  next();
}

app.use(attachSession);

// Lock admin.html behind admin auth BEFORE static middleware serves it
function requireAdmin(req, res, next) {
  const headerKey = req.get('x-admin-key') || '';
  const hasValidKey = ADMIN_KEY && headerKey &&
    Buffer.from(headerKey).length === Buffer.from(ADMIN_KEY).length &&
    crypto.timingSafeEqual(Buffer.from(headerKey), Buffer.from(ADMIN_KEY));

  const isAdminSession = req.session && req.session.role === 'admin';

  if (hasValidKey || isAdminSession) return next();
  return res.status(403).json({ ok: false, message: 'Admin access required.' });
}

app.get('/admin.html', (req, res) => {
  const isAdminSession = req.session && req.session.role === 'admin';
  if (!isAdminSession) {
    return res.status(403).send('Forbidden: Admin session required.');
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

// Block admins from dashboard.html and require a session for normal users
app.get('/dashboard.html', (req, res) => {
  if (!req.session) {
    return res.redirect('/');
  }
  if (req.session.role === 'admin') {
    return res.redirect('/admin.html');
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'dashboard.html'));
});

app.use(express.static(PUBLIC_DIR, { index: false }));

function mapDbUser(row) {
  const fallbackBalance = Number(row.balance ?? 0);
  return {
    username: row.username,
    role: row.role || 'user',
    balance: fallbackBalance,
    savingsBalance: Number(row.savings_balance ?? fallbackBalance),
    checkingBalance: Number(row.checking_balance ?? 0),
    status: row.status || 'active'
  };
}

app.get('/ping', (req, res) => res.send('ALIVE ON ' + PORT));

app.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ ok: false, message: 'Username and password are required.' });
  }

  try {
    const result = await pool.query(
      'SELECT username, password, role FROM public.users WHERE username = $1 LIMIT 1',
      [username]
    );
    const user = result.rows[0];
    if (!user || user.password !== password) {
      return res.status(401).json({ ok: false, message: 'Invalid username or password.' });
    }

    const role = user.role === 'admin' ? 'admin' : 'user';
    const redirectTo = role === 'admin' ? '/admin.html' : '/dashboard.html';
    const token = signToken({
      username: user.username,
      role,
      exp: Date.now() + 1000 * 60 * 60 * 12
    });

    res.setHeader('Set-Cookie', [
      `cf_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`
    ]);

    return res.json({ ok: true, username: user.username, role, redirectTo });
  } catch (err) {
    console.error('LOGIN DB ERROR:', err);
    return res.status(500).json({ ok: false, message: 'Server could not read user data.' });
  }
});

app.post('/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'cf_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  return res.json({ ok: true });
});

app.post('/update-users', requireAdmin, async (req, res) => {
  const { username, password, savingsBalance, checkingBalance, status, role } = req.body || {};
  if (!username || typeof username !== 'string') {
    return res.status(400).json({ ok: false, message: 'Username is required.' });
  }

  const savingsNum = Number(savingsBalance ?? 0);
  const checkingNum = Number(checkingBalance ?? 0);
  if (!Number.isFinite(savingsNum) || savingsNum < 0 || !Number.isFinite(checkingNum) || checkingNum < 0) {
    return res.status(400).json({ ok: false, message: 'Balances must be non-negative numbers.' });
  }

  const allowedStatuses = new Set(['active', 'frozen', 'under review', 'pending approval']);
  const cleanStatus = allowedStatuses.has(String(status || '').toLowerCase())
    ? String(status).toLowerCase()
    : 'active';
  const cleanRole = role === 'admin' ? 'admin' : 'user';
  const fallbackPassword = password || crypto.randomBytes(12).toString('hex');

  try {
    await pool.query(
      `INSERT INTO public.users (
         username, password, role, balance, savings_balance, checking_balance, status, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (username) DO UPDATE SET
         password = COALESCE(NULLIF($2, ''), public.users.password),
         role = COALESCE($3, public.users.role),
         balance = $4,
         savings_balance = $5,
         checking_balance = $6,
         status = $7,
         updated_at = NOW()`,
      [username, password || '', cleanRole, savingsNum, savingsNum, checkingNum, cleanStatus]
    );

    // Ensure brand-new users still receive a password if omitted
    if (!password) {
      await pool.query(
        `UPDATE public.users
         SET password = COALESCE(NULLIF(password, ''), $2)
         WHERE username = $1`,
        [username, fallbackPassword]
      );
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('UPDATE-USERS DB ERROR:', err);
    return res.status(500).json({ ok: false, message: 'Could not save user to database.' });
  }
});

app.get('/users', async (req, res) => {
  if (!req.session) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    if (req.session.role === 'admin') {
      const result = await pool.query(
        `SELECT username, role, balance, savings_balance, checking_balance, status
         FROM public.users
         ORDER BY username ASC`
      );
      return res.json(result.rows.map(mapDbUser));
    }

    const result = await pool.query(
      `SELECT username, role, balance, savings_balance, checking_balance, status
       FROM public.users
       WHERE username = $1
       LIMIT 1`,
      [req.session.username]
    );
    if (!result.rows[0]) {
      return res.status(404).json({ error: 'User not found.' });
    }
    return res.json([mapDbUser(result.rows[0])]);
  } catch (err) {
    console.error('USERS DB ERROR:', err);
    return res.status(500).json({ error: 'Could not read user data.' });
  }
});

app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'), (err) => {
    if (err) {
      console.error('SENDFILE ERROR:', err);
      if (!res.headersSent) res.status(500).send(err.message);
    }
  });
});

app.listen(PORT, HOST, () => console.log(`Server running on http://${HOST}:${PORT}`));