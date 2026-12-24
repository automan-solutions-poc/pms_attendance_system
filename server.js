require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const sheets = require('./sheets');
const { resolveLocation, nameSaved, checkAllowed } = require('./location');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const sessions = new Map();

function sessionMiddleware(req, res, next) {
  const token = req.headers['x-session-token'];
  if (token && sessions.has(token)) {
    req.user = sessions.get(token);
  }
  next();
}

app.use(sessionMiddleware);

app.post('/api/auth', async (req, res) => {
  const { username } = req.body;
  const result = await sheets.authenticateUser(username);
  if (result.success) {
    const token = Date.now().toString(36) + Math.random().toString(36).slice(2);
    sessions.set(token, { username: result.username, displayName: result.displayName, sheetName: result.sheetName });
    await sheets.ensureSheetExists(result.sheetName);
    res.json({ success: true, token, displayName: result.displayName });
  } else {
    res.json(result);
  }
});

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  next();
}

app.get('/api/status', requireAuth, async (req, res) => {
  const status = await sheets.getTodayStatus(req.user.sheetName);
  const places = await sheets.getPlaces();
  res.json({ ...status, inLocation: nameSaved(places, status.inLocation), outLocation: nameSaved(places, status.outLocation) });
});

app.post('/api/punch-in', requireAuth, async (req, res) => {
  const { latitude, longitude } = req.body || {};
  const blocked = await checkAllowed(latitude, longitude);
  if (blocked) return res.json({ success: false, message: blocked });
  const location = await resolveLocation(latitude, longitude);
  const result = await sheets.punchIn(req.user.sheetName, location);
  res.json(result);
});

app.post('/api/punch-out', requireAuth, async (req, res) => {
  const { latitude, longitude } = req.body || {};
  const blocked = await checkAllowed(latitude, longitude);
  if (blocked) return res.json({ success: false, message: blocked });
  const location = await resolveLocation(latitude, longitude);
  const result = await sheets.punchOut(req.user.sheetName, location);
  res.json(result);
});

app.get('/api/history', requireAuth, async (req, res) => {
  const records = await sheets.getAttendance(req.user.sheetName);
  const places = await sheets.getPlaces();
  res.json(records.map(r => ({ ...r, inLocation: nameSaved(places, r.inLocation), outLocation: nameSaved(places, r.outLocation) })));
});

app.get('/api/users', async (req, res) => {
  const users = await sheets.getUsers();
  res.json(users.map(u => ({ username: u.username, displayName: u.displayName, sheetName: u.sheetName })));
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Attendance tracker running at http://localhost:${PORT}`);
});
