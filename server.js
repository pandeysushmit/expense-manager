const http = require("http");
const fs = require("fs/promises");
const path = require("path");
const { MongoClient } = require("mongodb");

const PORT = Number(process.env.PORT || 3000);
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017";
const MONGO_DB_NAME = process.env.MONGO_DB_NAME || "expense_manager";
const MONGO_COLLECTION = process.env.MONGO_COLLECTION || "state";
const ROOT = __dirname;
const STATE_ID = "singleton";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml"
};

function createDefaultState() {
  return {
    categories: ["Food", "Bills", "Travel", "Shopping", "Health", "Entertainment", "Rent", "Salary", "Other"],
    accounts: [],
    budgets: {},
    bills: [],
    transactions: []
  };
}

let mongoClient;
let stateCollection;

async function initMongo() {
  mongoClient = new MongoClient(MONGO_URI);
  await mongoClient.connect();
  const db = mongoClient.db(MONGO_DB_NAME);
  stateCollection = db.collection(MONGO_COLLECTION);
}

async function ensureStateDocument() {
  const existing = await stateCollection.findOne({ _id: STATE_ID });
  if (!existing) {
    await stateCollection.insertOne({ _id: STATE_ID, ...createDefaultState() });
  }
}

async function readState() {
  await ensureStateDocument();
  const doc = await stateCollection.findOne({ _id: STATE_ID });
  if (!doc) return createDefaultState();
  const { _id, ...state } = doc;
  return state;
}

async function writeState(state) {
  await stateCollection.updateOne(
    { _id: STATE_ID },
    { $set: { ...state } },
    { upsert: true }
  );
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body is too large."));
        request.destroy();
      }
    });
    request.on("end", () => resolve(body));
    request.on("error", reject);
  });
}

function isValidState(value) {
  return value
    && Array.isArray(value.categories)
    && Array.isArray(value.accounts)
    && Array.isArray(value.bills)
    && Array.isArray(value.transactions)
    && value.budgets
    && typeof value.budgets === "object"
    && !Array.isArray(value.budgets);
}

async function handleApi(request, response, pathname) {
  if (pathname === "/api/health") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (pathname === "/api/state" && request.method === "GET") {
    sendJson(response, 200, await readState());
    return;
  }

  if (pathname === "/api/state" && request.method === "PUT") {
    const body = await readRequestBody(request);
    const nextState = JSON.parse(body || "{}");
    if (!isValidState(nextState)) {
      sendJson(response, 400, { error: "Invalid expense manager data." });
      return;
    }
    await writeState(nextState);
    sendJson(response, 200, nextState);
    return;
  }

  if (pathname === "/api/reset" && request.method === "POST") {
    const freshState = createDefaultState();
    await writeState(freshState);
    sendJson(response, 200, freshState);
    return;
  }

  sendJson(response, 404, { error: "API route not found." });
}

function safeStaticPath(pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const decoded = decodeURIComponent(requested);
  const filePath = path.normalize(path.join(ROOT, decoded));
  return filePath.startsWith(ROOT) ? filePath : null;
}

async function serveStatic(response, pathname) {
  const filePath = safeStaticPath(pathname);
  if (!filePath) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const file = await fs.readFile(filePath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream"
    });
    response.end(file);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url.pathname);
      return;
    }
    await serveStatic(response, url.pathname);
  } catch (error) {
    sendJson(response, 500, { error: error.message || "Something went wrong." });
  }
});

async function startServer() {
  await initMongo();
  await ensureStateDocument();
  server.listen(PORT, () => {
    console.log(`Expense Manager running at http://localhost:${PORT}`);
    console.log(`MongoDB connected: ${MONGO_URI} (${MONGO_DB_NAME}.${MONGO_COLLECTION})`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start server:", error.message);
  process.exit(1);
});
