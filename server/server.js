require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { initDatabase } = require('./db');

const app = express();
const PORT = process.env.PORT || 4000;
app.set('trust proxy', 1);

const DEFAULT_ALLOWED_ORIGINS = 'https://test-maker-delta.vercel.app,http://localhost:4000,http://localhost:3000';
const allowedOrigins = (process.env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS)
  .split(',')
  .map(o => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

// Restrict browser CORS requests to configured allowed origins (non-CORS/same-origin without Origin pass through)
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    const cleanOrigin = String(origin).trim().replace(/\/+$/, '');
    if (allowedOrigins.includes(cleanOrigin)) {
      return callback(null, true);
    }
    const err = new Error('Not allowed by CORS');
    err.statusCode = 403;
    return callback(err);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-screen-size', 'x-timezone-offset']
}));

// Body parsers with generous limits for question payloads
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Health Check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'CBT Presenter Platform API'
  });
});

// API Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/sessions', require('./routes/sessions'));
app.use('/api/tests', require('./routes/tests'));
app.use('/api/admin', require('./routes/admin'));

// Static Client Application
const clientPath = path.join(__dirname, '..', 'client');
app.use(express.static(clientPath));

// SPA Fallback: All unmatched non-API routes serve index.html
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint not found' });
  }
  res.sendFile(path.join(clientPath, 'index.html'));
});

// Global error handler: ensures API routes always return valid JSON instead of HTML error pages
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = err.statusCode || err.status || 500;
  let message = err.message || 'Internal server error';
  if (err.code === 'LIMIT_FILE_SIZE') {
    status = 413;
    message = 'Uploaded file exceeds the 50MB size limit.';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Request payload is too large.';
  }
  console.error(`[Server Error] ${req.method} ${req.originalUrl}:`, message);
  if (req.path.startsWith('/api/') || (req.originalUrl && req.originalUrl.startsWith('/api/'))) {
    return res.status(status).json({ error: message });
  }
  return res.status(status).send(`<h3>Error ${status}: ${message}</h3>`);
});

// Export app for serverless platforms (Vercel)
module.exports = app;

// Start Server and Initialize Database (for non-serverless environments)
async function bootstrap() {
  try {
    await initDatabase();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`====================================================`);
      console.log(`  CBT PRESENTER & EXAM PLATFORM`);
      console.log(`  Server running on http://localhost:${PORT}`);
      if (process.env.ADMIN_EMAIL) {
        console.log(`  Admin Email configured: ${process.env.ADMIN_EMAIL}`);
      } else {
        console.log(`  Admin setup: Set ADMIN_EMAIL and ADMIN_PASSWORD in .env`);
      }
      console.log(`====================================================`);
    });
  } catch (err) {
    console.error('Fatal initialization error:', err);
    process.exit(1);
  }
}

if (require.main === module) {
  bootstrap();
}
