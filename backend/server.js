// backend/server.js
// Serveur Node.js stable pour SmartAccess (SQLite)
// Dépendances : express, sqlite3, cors
// Installer : npm install express sqlite3 cors

const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

/* -------------------------
   Middleware - MUST be early
------------------------- */
app.use(cors());
app.use(express.json());

// simple logger for every request (helpful while debugging)
app.use((req, res, next) => {
  console.log(new Date().toISOString(), req.method, req.url);
  next();
});

/* -------------------------
   Database init
------------------------- */
const DB_FILE = path.join(__dirname, 'access_control.db');

// ensure folder exists (defensive)
const dbDir = path.dirname(DB_FILE);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new sqlite3.Database(DB_FILE, (err) => {
  if (err) {
    console.error('❌ SQLite open error:', err.message);
    process.exit(1);
  }

  console.log("DB utilisée :", DB_FILE);

});

// Create tables if not exists (safe)
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      email TEXT UNIQUE,
      password TEXT,
      role TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      badgeId TEXT UNIQUE,
      department TEXT,
      status TEXT,
      createdAt TEXT,
      lastAccess TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      deviceId TEXT UNIQUE,
      secretKey TEXT,
      location TEXT,
      status TEXT,
      lastSeen TEXT,
      registeredAt TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS access_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      badgeId TEXT,
      deviceId TEXT,
      status TEXT,
      timestamp TEXT
    )
  `);

  // default admin (if missing) - WARNING: password is plaintext for demo; hash for prod
  db.get(`SELECT * FROM users WHERE email = ?`, ['admin@smartaccess.com'], (err, user) => {
    if (err) console.error('DB error checking admin:', err.message);
    if (!user) {
      db.run(
        `INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)`,
        ['Admin', 'admin@smartaccess.com', 'admin123', 'admin'],
        (err2) => {
          if (err2) console.error('Error creating admin:', err2.message);
          else console.log('👤 Admin créé : admin@smartaccess.com / admin123');
        }
      );
    }
  });
});

/* -------------------------
   Helper utilities
------------------------- */
function nowISO() {
  return new Date().toISOString();
}

function sendServerError(res, err) {
  console.error('Server error:', err && err.message ? err.message : err);
  return res.status(500).json({ success: false, error: 'Internal server error' });
}

/* -------------------------
   API ROUTES
   (All API routes must be defined BEFORE serving static files/wildcard)
------------------------- */
/* =========================
   SIMULATION RFID (TEST)
========================= */
app.post('/api/simulate-rfid', (req, res) => {
  const { badgeId } = req.body;

  if (!badgeId) {
    return res.json({ success: false, message: 'Badge manquant' });
  }

  // Chercher employé actif
  db.get(
    'SELECT * FROM employees WHERE badgeId = ? AND status = "active"',
    [badgeId],
    (err, emp) => {
      if (err) {
        return res.status(500).json({ success: false });
      }

      const granted = !!emp;

      // Log accès
      db.run(
        `INSERT INTO access_logs (badgeId, deviceId, status, timestamp)
         VALUES (?, ?, ?, ?)`,
        [
          badgeId,
          'SIMULATOR',
          granted ? 'success' : 'denied',
          new Date().toISOString()
        ]
      );

      if (granted) {
        res.json({
          success: true,
          log: {
            badgeId,
            employeeName: emp.name,
            status: 'success'
          }
        });
      } else {
        res.json({
          success: false,
          message: 'Accès refusé (badge inconnu ou inactif)'
        });
      }
    }
  );
});

/* ---- Auth ---- */
app.post('/api/login', (req, res) => {
  const email = String(req.body.email || '').trim();
  const password = String(req.body.password || '').trim();

  if (!email || !password) {
    return res.status(400).json({ success: false, message: 'email & password required' });
  }

  db.get('SELECT id, name, email, role FROM users WHERE email = ? AND password = ?', [email, password], (err, user) => {
    if (err) return sendServerError(res, err);
    if (!user) return res.status(401).json({ success: false, message: 'Invalid credentials' });
    res.json({ success: true, user });
  });
});

/* ---- Employees (CRUD) ---- */
app.get('/api/employees', (req, res) => {
  db.all('SELECT * FROM employees ORDER BY id DESC', (err, rows) => {
    if (err) return sendServerError(res, err);
    res.json({ success: true, employees: rows || [] });
  });
});

app.post('/api/employees', (req, res) => {
  const name = String(req.body.name || '').trim();
  const badgeId = String(req.body.badgeId || '').trim();
  const department = String(req.body.department || '').trim();
  const status = String(req.body.status || 'active').trim();

  if (!badgeId) {
    return res.status(400).json({ success: false, message: 'badgeId requis' });
  }

  db.run(
    `INSERT INTO employees (name, badgeId, department, status, createdAt)
     VALUES (?, ?, ?, ?, ?)`,
    [name || 'Employé', badgeId, department || '', status || 'active', nowISO()],
    function (err) {
      if (err) {
        // unique constraint -> badge exists
        if (err.message && err.message.includes('UNIQUE')) {
          return res.status(400).json({ success: false, message: 'badgeId existe déjà' });
        }
        return sendServerError(res, err);
      }
      res.status(201).json({ success: true, employeeId: this.lastID });
    }
  );
});

app.put('/api/employees/:id', (req, res) => {
  const id = parseInt(req.params.id);
  const name = String(req.body.name || '').trim();
  const badgeId = String(req.body.badgeId || '').trim();
  const department = String(req.body.department || '').trim();
  const status = String(req.body.status || '').trim();

  db.run(
    `UPDATE employees SET name = ?, badgeId = ?, department = ?, status = ? WHERE id = ?`,
    [name, badgeId, department, status, id],
    function (err) {
      if (err) return sendServerError(res, err);
      if (this.changes === 0) return res.status(404).json({ success: false, message: 'Employé non trouvé' });
      res.json({ success: true, updated: this.changes });
    }
  );
});

app.delete('/api/employees/:id', (req, res) => {
  const id = parseInt(req.params.id);
  db.run('DELETE FROM employees WHERE id = ?', [id], function (err) {
    if (err) return sendServerError(res, err);
    if (this.changes === 0) return res.status(404).json({ success: false, message: 'Employé non trouvé' });
    res.json({ success: true, deleted: this.changes });
  });
});

/* ---- Devices (CRUD & associate) ---- */
app.get('/api/devices', (req, res) => {
  db.all('SELECT * FROM devices ORDER BY id DESC', (err, rows) => {
    if (err) return sendServerError(res, err);
    res.json({ success: true, devices: rows || [] });
  });
});

app.post('/api/devices', (req, res) => {
  const name = String(req.body.name || '').trim();
  const deviceId = String(req.body.deviceId || '').trim();
  const location = String(req.body.location || '').trim();

  if (!deviceId) return res.status(400).json({ success: false, message: 'deviceId requis' });

  const secretKey = 'SK-' + Math.random().toString(36).substring(2, 10);

  db.run(
    `INSERT INTO devices (name, deviceId, secretKey, location, status, registeredAt)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [name || 'ESP32', deviceId, secretKey, location || '', 'offline', nowISO()],
    function (err) {
      if (err) {
        if (err.message && err.message.includes('UNIQUE')) {
          return res.status(400).json({ success: false, message: 'deviceId existe déjà' });
        }
        return sendServerError(res, err);
      }
      res.status(201).json({
        success: true,
        device: { id: this.lastID, deviceId, secretKey, name, location }
      });
    }
  );
});

app.put('/api/devices/:id', (req, res) => {
  const id = parseInt(req.params.id);
  const name = String(req.body.name || '').trim();
  const location = String(req.body.location || '').trim();
  const status = String(req.body.status || '').trim();

  db.run(
    `UPDATE devices SET name = ?, location = ?, status = ? WHERE id = ?`,
    [name, location, status, id],
    function (err) {
      if (err) return sendServerError(res, err);
      if (this.changes === 0) return res.status(404).json({ success: false, message: 'Appareil non trouvé' });
      res.json({ success: true, updated: this.changes });
    }
  );
});

app.delete('/api/devices/:id', (req, res) => {
  const id = parseInt(req.params.id);
  db.run('DELETE FROM devices WHERE id = ?', [id], function (err) {
    if (err) return sendServerError(res, err);
    if (this.changes === 0) return res.status(404).json({ success: false, message: 'Appareil non trouvé' });
    res.json({ success: true, deleted: this.changes });
  });
});

/* ---- ESP32 auto-register (called by device at boot) ----
   The ESP32 should POST { chipId } or { deviceId } to register itself.
   We accept both names but store in deviceId column.
*/
app.post('/api/esp32/register', (req, res) => {
  const chipId = String(req.body.chipId || req.body.deviceId || '').trim();
  if (!chipId) return res.status(400).json({ success: false, message: 'chipId requis' });

  // Upsert: if exists, update lastSeen/status; otherwise insert with a generated secretKey
  db.get('SELECT * FROM devices WHERE deviceId = ?', [chipId], (err, device) => {
    if (err) return sendServerError(res, err);

    if (device) {
      db.run('UPDATE devices SET status = ?, lastSeen = ? WHERE deviceId = ?', ['online', nowISO(), chipId], (err2) => {
        if (err2) return sendServerError(res, err2);
        return res.json({ success: true, deviceId: chipId, existing: true });
      });
    } else {
      const secretKey = 'SK-' + Math.random().toString(36).substring(2, 10);
      db.run(
        `INSERT INTO devices (name, deviceId, secretKey, status, registeredAt, lastSeen)
         VALUES (?, ?, ?, ?, ?, ?)`,
        ['ESP32 non associé', chipId, secretKey, 'online', nowISO(), nowISO()],
        function (err3) {
          if (err3) {
            if (err3.message && err3.message.includes('UNIQUE')) {
              // race condition, try update
              db.run('UPDATE devices SET status = ?, lastSeen = ? WHERE deviceId = ?', ['online', nowISO(), chipId]);
              return res.json({ success: true, deviceId: chipId, existing: true });
            }
            return sendServerError(res, err3);
          }
          res.status(201).json({ success: true, deviceId: chipId, secretKey });
        }
      );
    }
  });
});

/* ---- ESP32 scan (RFID read) ----
   Body should contain { deviceId, secretKey, badgeId } (secretKey optional depending on your policy)
*/
app.post('/api/esp32/scan', (req, res) => {
  const deviceId = String(req.body.deviceId || '').trim();
  const secretKey = String(req.body.secretKey || '').trim();
  const badgeId = String(req.body.badgeId || req.body.uid || '').trim();

  if (!deviceId || !badgeId) {
    return res.status(400).json({ success: false, message: 'deviceId et badgeId requis' });
  }

  // Verify device and optional secretKey
  db.get('SELECT * FROM devices WHERE deviceId = ?', [deviceId], (err, dev) => {
    if (err) return sendServerError(res, err);
    if (!dev) {
      // device unknown -> deny and log
      db.run('INSERT INTO access_logs (badgeId, deviceId, status, timestamp) VALUES (?, ?, ?, ?)', [badgeId, deviceId, 'denied', nowISO()]);
      return res.status(401).json({ success: false, accessGranted: false, message: 'Appareil non enregistré' });
    }

    // if device has a secretKey and secretKey was provided, verify
    if (dev.secretKey && secretKey && dev.secretKey !== secretKey) {
      db.run('INSERT INTO access_logs (badgeId, deviceId, status, timestamp) VALUES (?, ?, ?, ?)', [badgeId, deviceId, 'denied', nowISO()]);
      return res.status(401).json({ success: false, accessGranted: false, message: 'Clé invalide' });
    }

    // Now check employee
    db.get('SELECT * FROM employees WHERE badgeId = ? AND status = ?', [badgeId, 'active'], (err2, emp) => {
      if (err2) return sendServerError(res, err2);

      const granted = !!emp;
      const status = granted ? 'success' : 'denied';

      db.run('INSERT INTO access_logs (badgeId, deviceId, status, timestamp) VALUES (?, ?, ?, ?)', [badgeId, deviceId, status, nowISO()], (err3) => {
        if (err3) console.error('log insert error:', err3.message);
        // Update lastAccess when granted
        if (granted) {
          db.run('UPDATE employees SET lastAccess = ? WHERE badgeId = ?', [nowISO(), badgeId]);
        }
        res.json({ success: true, accessGranted: granted });
      });
    });
  });
});

/* ---- Access logs and stats ---- */
app.get('/api/access-logs', (req, res) => {
  const limit = parseInt(req.query.limit || '100', 10);

  const sql = `
    SELECT 
      al.id,
      al.badgeId,
      al.deviceId,
      al.status,
      al.timestamp,
      e.name AS employeeName,
      d.location AS door
    FROM access_logs al
    LEFT JOIN employees e ON e.badgeId = al.badgeId
    LEFT JOIN devices d ON d.deviceId = al.deviceId
    ORDER BY al.id DESC
    LIMIT ?
  `;

  db.all(sql, [limit], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ success: false });
    }
    res.json({ success: true, logs: rows });
  });
});


app.get('/api/stats', (req, res) => {
  db.all('SELECT * FROM devices', (err, devices) => {
    if (err) return sendServerError(res, err);
    db.all('SELECT * FROM employees', (err2, employees) => {
      if (err2) return sendServerError(res, err2);
      db.all('SELECT * FROM access_logs', (err3, logs) => {
        if (err3) return sendServerError(res, err3);

        const today = new Date().toDateString();
        const todayLogs = logs.filter(l => new Date(l.timestamp).toDateString() === today);
        res.json({
          success: true,
          stats: {
            totalDevices: devices.length,
            totalEmployees: employees.length,
            totalLogs: logs.length,
            todayAccess: todayLogs.length,
            todayAuthorized: todayLogs.filter(l => l.status === 'success').length,
            todayDenied: todayLogs.filter(l => l.status === 'denied').length,
            onlineDevices: devices.filter(d => d.status === 'online').length
          }
        });
      });
    });
  });
});

/* ---- Debug route: dump employees & devices ---- */
app.get('/debug/db', (req, res) => {
  db.all('SELECT * FROM employees', (err, employees) => {
    if (err) return sendServerError(res, err);
    db.all('SELECT * FROM devices', (err2, devices) => {
      if (err2) return sendServerError(res, err2);
      res.json({ employees: employees || [], devices: devices || [] });
    });
  });
});

/* -------------------------
   Serve frontend static files
   (API routes must be above)
------------------------- */
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');
if (fs.existsSync(FRONTEND_DIR)) {
  app.use(express.static(FRONTEND_DIR));
  // For SPA: serve index.html for unknown non-API GETs
  app.get(['/', '/index.html'], (req, res) => {
    res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
  });
}

/* -------------------------
   Safety: catch-all for unknown API routes -> 404
   (Keep after API and before static wildcard)
------------------------- */
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: 'API route not found' });
});

/* -------------------------
   Global error handlers / process handlers
------------------------- */
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});
app.delete('/api/devices/:deviceId', (req, res) => {
  const deviceId = String(req.params.deviceId).trim().toUpperCase();

  db.run(
    `DELETE FROM devices WHERE deviceId = ?`,
    [deviceId],
    function (err) {
      if (err) {
        return res.status(500).json({
          success: false,
          message: "Erreur serveur"
        });
      }

      if (this.changes === 0) {
        return res.status(404).json({
          success: false,
          message: "Device introuvable"
        });
      }

      res.json({
        success: true,
        message: "Device supprimé avec succès"
      });
    }
  );
});

/* -------------------------
   Start server (last)
------------------------- */
app.listen(PORT, () => {
  console.log(`🚀 Server listening on http://localhost:${PORT}`);
});
