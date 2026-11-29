require('dotenv').config();
const express = require('express');
const mysql = require('mysql2');
const multer = require('multer');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// Store uploaded photos in memory so we can save them directly into MySQL
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
});

// Connect to Aiven Cloud MySQL Database
const db = mysql.createPool({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { rejectUnauthorized: false }
});

db.getConnection((err, connection) => {
    if (err) {
        console.error('Database connection failed:', err.message);
    } else {
        console.log('Connected to Aiven Cloud MySQL!');
        connection.release();
    }
});

// WEB DASHBOARD: Visual UI at root URL (/)
app.get('/', (req, res) => {
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Anti-Theft Live Dashboard</title>
    <style>
        body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
        .container { max-width: 900px; margin: 0 auto; }
        h1 { margin: 0 0 6px; font-size: 1.6rem; }
        p.sub { color: #94a3b8; margin: 0 0 20px; }
        .search-bar { display: flex; gap: 10px; margin-bottom: 24px; }
        input { flex: 1; padding: 12px 14px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #fff; font-size: 1rem; }
        button { padding: 12px 20px; border-radius: 8px; border: none; background: #3b82f6; color: #fff; font-weight: 600; cursor: pointer; }
        button:hover { background: #2563eb; }
        .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 16px; }
        .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; }
        .card img { width: 100%; height: 220px; object-fit: cover; background: #020617; display: block; }
        .no-img { height: 220px; display: flex; align-items: center; justify-content: center; background: #020617; color: #64748b; font-size: 0.9rem; }
        .info { padding: 14px; }
        .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #dc2626; color: #fff; font-size: 0.75rem; font-weight: 700; margin-bottom: 8px; }
        .meta { font-size: 0.88rem; color: #cbd5e1; line-height: 1.6; }
    </style>
</head>
<body>
    <div class="container">
        <h1>Anti-Theft Security Monitor</h1>
        <p class="sub">Enter a registered device IMEI to inspect captured intruder photos and alert logs.</p>
        <div class="search-bar">
            <input id="imeiInput" type="text" value="867530999123456" placeholder="Enter Device IMEI..." />
            <button onclick="loadLogs()">Fetch Logs</button>
        </div>
        <div id="status" class="sub"></div>
        <div id="grid" class="grid"></div>
    </div>
    <script>
        async function loadLogs() {
            const imei = document.getElementById('imeiInput').value.trim();
            const grid = document.getElementById('grid');
            const status = document.getElementById('status');
            if (!imei) return;
            status.textContent = 'Loading theft logs...';
            grid.innerHTML = '';
            try {
                const res = await fetch('/api/logs/' + encodeURIComponent(imei));
                const logs = await res.json();
                if (!logs.length) {
                    status.textContent = 'No theft logs found for IMEI ' + imei;
                    return;
                }
                status.textContent = 'Showing ' + logs.length + ' alert(s) for IMEI ' + imei;
                logs.forEach(function(log) {
                    const card = document.createElement('div');
                    card.className = 'card';
                    const time = new Date(log.event_timestamp).toLocaleString();
                    const imgHtml = log.photo_filepath
                        ? '<img src="' + log.photo_filepath + '" alt="Intruder photo" onerror="this.outerHTML=\\'<div class=no-img>Legacy local photo (re-upload to view)</div>\\'" />'
                        : '<div class="no-img">No photo attached</div>';
                    card.innerHTML = imgHtml +
                        '<div class="info">' +
                        '<span class="badge">' + log.event_type + '</span>' +
                        '<div class="meta">' +
                        '<div><strong>Log ID:</strong> #' + log.log_id + '</div>' +
                        '<div><strong>Battery:</strong> ' + log.battery_level + '%</div>' +
                        '<div><strong>Time:</strong> ' + time + '</div>' +
                        '</div></div>';
                    grid.appendChild(card);
                });
            } catch (e) {
                status.textContent = 'Failed to load logs.';
            }
        }
        loadLogs();
    </script>
</body>
</html>`);
});

// ENDPOINT 1: User Login
app.post('/api/login', (req, res) => {
    const { email, password } = req.body;
    const sql = 'SELECT user_id, full_name, email FROM Users WHERE email = ? AND password_hash = ?';

    db.query(sql, [email, password], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        if (results.length === 0) return res.status(401).json({ message: 'Invalid credentials' });

        res.json({ message: 'Login successful', user: results[0] });
    });
});

// ENDPOINT 2: Report Theft & Save Photo in MySQL
app.post('/api/report-theft', upload.single('photo'), (req, res) => {
    const { imei_number, event_type, battery_level } = req.body;
    const photo_data = req.file ? req.file.buffer : null;
    const photo_mime = req.file ? req.file.mimetype : null;

    const sql = `
        INSERT INTO Theft_Logs (imei_number, event_type, battery_level, photo_data, photo_mime)
        VALUES (?, ?, ?, ?, ?)
    `;

    db.query(sql, [imei_number, event_type, battery_level, photo_data, photo_mime], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        const logId = result.insertId;
        const photoUrl = photo_data ? `/api/photo/${logId}` : null;

        db.query('UPDATE Theft_Logs SET photo_filepath = ? WHERE log_id = ?', [photoUrl, logId], () => {
            res.status(201).json({
                message: 'Theft logged successfully!',
                log_id: logId,
                photo_url: photoUrl
            });
        });
    });
});

// ENDPOINT 3: Fetch Theft Logs (metadata only, excludes raw binary blob)
app.get('/api/logs/:imei', (req, res) => {
    const imei = req.params.imei;
    const sql = `
        SELECT log_id, imei_number, event_type, photo_filepath, battery_level, event_timestamp
        FROM Theft_Logs
        WHERE imei_number = ?
        ORDER BY event_timestamp DESC
    `;

    db.query(sql, [imei], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});

// ENDPOINT 4: Serve Captured Photo Directly from MySQL
app.get('/api/photo/:id', (req, res) => {
    const sql = 'SELECT photo_data, photo_mime FROM Theft_Logs WHERE log_id = ?';

    db.query(sql, [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        if (results.length === 0 || !results[0].photo_data) {
            return res.status(404).send('Photo not found');
        }
        res.set('Content-Type', results[0].photo_mime || 'image/jpeg');
        res.send(results[0].photo_data);
    });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));