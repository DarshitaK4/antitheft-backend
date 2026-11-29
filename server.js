require('dotenv').config();
const express = require('express');
const mysql = require('mysql2');
const multer = require('multer');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

// Create an 'uploads' folder automatically to store thief photos
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}
app.use('/uploads', express.static(uploadDir));

// Configure Multer for photo uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'uploads/'),
    filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname)
});
const upload = multer({ storage: storage });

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

// ENDPOINT 2: Report Theft & Upload Photo
app.post('/api/report-theft', upload.single('photo'), (req, res) => {
    const { imei_number, event_type, battery_level } = req.body;
    const photo_filepath = req.file ? `/uploads/${req.file.filename}` : null;

    const sql = `
        INSERT INTO Theft_Logs (imei_number, event_type, photo_filepath, battery_level)
        VALUES (?, ?, ?, ?)
    `;

    db.query(sql, [imei_number, event_type, photo_filepath, battery_level], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.status(201).json({
            message: 'Theft logged successfully!',
            log_id: result.insertId,
            photo_url: photo_filepath
        });
    });
});

// ENDPOINT 3: Fetch Theft Logs
app.get('/api/logs/:imei', (req, res) => {
    const imei = req.params.imei;
    const sql = 'SELECT * FROM Theft_Logs WHERE imei_number = ? ORDER BY event_timestamp DESC';

    db.query(sql, [imei], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));