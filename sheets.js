const { google } = require('googleapis');
const path = require('path');

const SPREADSHEET_ID = process.env.SPREADSHEET_ID;

let sheetsClient = null;

function getISTTimeStrings() {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istTime = new Date(now.getTime() + istOffset);
  const y = istTime.getUTCFullYear();
  const m = String(istTime.getUTCMonth() + 1).padStart(2, '0');
  const d = String(istTime.getUTCDate()).padStart(2, '0');
  const dateStr = `${y}-${m}-${d}`;
  const hh = String(istTime.getUTCHours()).padStart(2, '0');
  const mm = String(istTime.getUTCMinutes()).padStart(2, '0');
  const ss = String(istTime.getUTCSeconds()).padStart(2, '0');
  const timeStr = `${hh}:${mm}:${ss}`;
  return { dateStr, timeStr };
}

function calcDuration(inTime, outTime) {
  if (!inTime || !outTime) return '';
  const [inH, inM] = inTime.split(':').map(Number);
  const [outH, outM] = outTime.split(':').map(Number);
  const inMin = inH * 60 + inM;
  const outMin = outH * 60 + outM;
  let diff = outMin - inMin;
  if (diff <= 0) diff += 1440;
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

async function getSheetsClient() {
  if (sheetsClient) return sheetsClient;

  const auth = new google.auth.GoogleAuth({
    keyFile: path.join(__dirname, 'credentials.json'),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const authClient = await auth.getClient();
  sheetsClient = google.sheets({ version: 'v4', auth: authClient });
  return sheetsClient;
}

async function getUsers() {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: 'Users!A:C',
  });
  const rows = res.data.values || [];
  const users = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0]) {
      const displayName = (rows[i][2] || rows[i][0]).toString().trim();
      users.push({
        username: rows[i][0].toString().toLowerCase().trim(),
        sheetName: (rows[i][1] || displayName).toString().trim(),
        displayName,
      });
    }
  }
  return users;
}

let placesCache = { at: 0, places: [] };

// Reads the Places tab: Name | Coordinates ("lat, lng") | Radius in metres (default 100)
async function getPlaces() {
  if (Date.now() - placesCache.at < 30000) return placesCache.places;
  let places = [];
  try {
    const sheets = await getSheetsClient();
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: 'Places!A2:C',
      valueRenderOption: 'UNFORMATTED_VALUE',
    });
    for (const [name, coords, radius] of res.data.values || []) {
      const m = String(coords || '').match(/^\s*\(?(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\)?\s*$/);
      const label = String(name || '').trim();
      if (label && m) {
        places.push({ name: label, lat: Number(m[1]), lng: Number(m[2]), radius: Number(radius) > 0 ? Number(radius) : 100 });
      }
    }
  } catch (err) {
    // A missing tab or failed read must never stop someone from punching
    console.error('Could not read Places tab:', err.message);
    places = placesCache.places;
  }
  placesCache = { at: Date.now(), places };
  return places;
}

async function authenticateUser(username) {
  if (!username || !username.trim()) {
    return { success: false, message: 'Please enter a username' };
  }
  const users = await getUsers();
  const match = users.find(u => u.username === username.toLowerCase().trim());
  if (!match) {
    return { success: false, message: 'User not found. Check with your admin.' };
  }
  return { success: true, username: match.username, displayName: match.displayName, sheetName: match.sheetName };
}

async function getTodayStatus(sheetName) {
  const sheets = await getSheetsClient();
  const { dateStr } = getISTTimeStrings();

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${sheetName}'!A:G`,
  });
  const rows = res.data.values || [];

  for (let i = rows.length - 1; i >= 1; i--) {
    if (rows[i][0] === dateStr) {
      return {
        punchedIn: true,
        punchedOut: !!rows[i][2],
        punchInTime: rows[i][1] || null,
        punchOutTime: rows[i][2] || null,
        inLocation: rows[i][4] || null,
        outLocation: rows[i][5] || null,
        duration: rows[i][6] || null,
      };
    }
  }
  return { punchedIn: false, punchedOut: false };
}

async function punchIn(sheetName, location) {
  const sheets = await getSheetsClient();
  const { dateStr, timeStr } = getISTTimeStrings();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${sheetName}'!A:G`,
  });
  const rows = res.data.values || [];

  for (let i = rows.length - 1; i >= 1; i--) {
    if (rows[i][0] === dateStr) {
      if (!rows[i][2]) {
        return { success: false, message: 'Already punched in. Punch out first.' };
      }
      return { success: false, message: 'Attendance already completed for today.' };
    }
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${sheetName}'!A:G`,
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [[dateStr, timeStr, '', 'Present', location ? location.cell : '', '', '']],
    },
  });

  return { success: true, message: `Punched in at ${timeStr}`, time: timeStr, location: location ? location.text : null };
}

async function punchOut(sheetName, location) {
  const sheets = await getSheetsClient();
  const { dateStr, timeStr } = getISTTimeStrings();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${sheetName}'!A:G`,
  });
  const rows = res.data.values || [];

  for (let i = rows.length - 1; i >= 1; i--) {
    if (rows[i][0] === dateStr && !rows[i][2]) {
      const rowNum = i + 1;
      const inTime = rows[i][1];
      const duration = inTime ? calcDuration(inTime, timeStr) : '';
      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${sheetName}'!C${rowNum}`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [[timeStr]] },
      });
      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${sheetName}'!F${rowNum}`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [[location ? location.cell : '']] },
      });
      if (duration) {
        await sheets.spreadsheets.values.update({
          spreadsheetId: SPREADSHEET_ID,
          range: `'${sheetName}'!G${rowNum}`,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [[duration]] },
        });
      }
      return { success: true, message: `Punched out at ${timeStr}`, time: timeStr, location: location ? location.text : null, duration };
    }
  }

  return { success: false, message: 'No punch-in found for today. Punch in first.' };
}

async function getAttendance(sheetName, limit = 20) {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${sheetName}'!A:G`,
  });
  const rows = res.data.values || [];

  const records = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0]) {
      records.push({
        date: rows[i][0],
        punchIn: rows[i][1] || '---',
        punchOut: rows[i][2] || '---',
        status: rows[i][3] || 'Present',
        inLocation: rows[i][4] || '',
        outLocation: rows[i][5] || '',
        duration: rows[i][6] || '',
      });
    }
  }
  return records.reverse().slice(0, limit);
}

async function ensureSheetExists(sheetName) {
  const sheets = await getSheetsClient();
  try {
    const res = await sheets.spreadsheets.get({
      spreadsheetId: SPREADSHEET_ID,
    });
    const sheetNames = res.data.sheets.map(s => s.properties.title);
    if (!sheetNames.includes(sheetName)) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: SPREADSHEET_ID,
        requestBody: {
          requests: [{
            addSheet: { properties: { title: sheetName } },
          }],
        },
      });
      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${sheetName}'!A1:G1`,
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [['Date', 'Punch In', 'Punch Out', 'Status', 'In Location', 'Out Location', 'Duration']],
        },
      });
    }
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  authenticateUser,
  getTodayStatus,
  punchIn,
  punchOut,
  getAttendance,
  ensureSheetExists,
  getUsers,
  getPlaces,
};
