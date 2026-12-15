require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const authRoutes = require("./src/routes/auth.routes");
const eventRoutes = require("./src/routes/events.routes");
const marketplaceRoutes = require("./src/routes/marketplace.routes");
const bookingRoutes = require("./src/routes/bookings.routes");
const invitationRoutes = require("./src/routes/invitations.routes");
const budgetRoutes = require("./src/routes/budget.routes");
const notificationRoutes = require("./src/routes/notifications.routes");
const availabilityRoutes = require("./src/routes/availability.routes");
const expenseRoutes = require("./src/routes/expenses.routes");
const { startReminderScheduler } = require("./src/services/reminder.service");
const { notFound, errorHandler } = require("./src/middleware/errors");
const { securityHeaders, createRateLimiter, csrfProtection } = require("./src/middleware/security");
const { getConfig } = require('./src/config/env');

const app = express();
const config = getConfig();
const clientOrigins = config.clientOrigins;
if (config.trustProxyHops > 0) app.set('trust proxy', config.trustProxyHops);
app.use(cors({
  origin(origin, callback) { callback(null, !origin || clientOrigins.includes(origin)); },
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Authorization', 'Content-Type']
}));
app.use(securityHeaders);
app.use(express.json({ limit: config.security.bodyLimit }));
app.use(csrfProtection(clientOrigins));
app.use(createRateLimiter({ windowMs: config.security.apiRateWindowMs, max: config.security.apiRateLimit, message: 'Too many requests; try again later' }));

// Serve Swagger UI using the OpenAPI document in the project root.
const swaggerUiDist = require("swagger-ui-dist").getAbsoluteFSPath();
app.use("/swagger-ui-assets", express.static(swaggerUiDist, { maxAge: '1d', immutable: true }));
app.get("/openapi.yaml", (_req, res) => {
  if (!config.security.enableApiDocs) return res.sendStatus(404);
  res.set("Cache-Control", "no-store").type("text/yaml").sendFile(path.join(__dirname, "openapi.yaml"));
});
app.get("/api-docs", (_req, res) => {
  if (!config.security.enableApiDocs) return res.sendStatus(404);
  res.set('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
  res.type("html").send(`<!doctype html>
<html><head><meta charset="utf-8"><title>Event Planning API - Swagger UI</title>
<link rel="stylesheet" href="/swagger-ui-assets/swagger-ui.css"></head>
<body><div id="swagger-ui"></div>
<script src="/swagger-ui-assets/swagger-ui-bundle.js"></script>
<script>window.onload = () => SwaggerUIBundle({ url: "/openapi.yaml", dom_id: "#swagger-ui", deepLinking: true });</script>
</body></html>`);
});

app.use("/app-assets", express.static(path.join(__dirname, "public"), { maxAge: '1h' }));
app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.get("/login", (_req, res) => res.sendFile(path.join(__dirname, "public", "login.html")));
app.get("/app", (_req, res) => res.sendFile(path.join(__dirname, "public", "dashboard.html")));

app.get("/api/health", async (_req, res, next) => {
  if (config.security.healthcheckToken && _req.get('Authorization') !== `Bearer ${config.security.healthcheckToken}`) return res.sendStatus(404);
  try {
    const { db } = require("./src/services");
    await db.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    next(err);
  }
});

app.use("/api/auth", createRateLimiter({ windowMs: config.security.authRateWindowMs, max: config.security.authRateLimit, key: req => `${req.ip}:${req.path}`, message: 'Too many authentication attempts; try again later' }));
app.use("/api/auth", authRoutes);
app.use("/api/events", eventRoutes);
app.use("/api", marketplaceRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api", invitationRoutes);
app.use("/api", budgetRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/availability", availabilityRoutes);
app.use("/api", expenseRoutes);

app.use(notFound);
app.use(errorHandler);

async function start() {
  if (config.production) {
    const pool = require('./src/config/db');
    await require('./src/config/security-schema').verifySecuritySchema(pool);
  }
  const server = app.listen(config.port, config.host, () => {
    console.log(`Event Planning API listening on ${config.host || 'all interfaces'}:${config.port}`);
    startReminderScheduler();
  });
  server.requestTimeout = config.security.requestTimeoutMs;
  server.headersTimeout = config.security.headersTimeoutMs;
  server.keepAliveTimeout = config.security.keepAliveTimeoutMs;
}

start().catch(error => { console.error(`STARTUP_FAILED: ${error.message}`); process.exitCode = 1; });
