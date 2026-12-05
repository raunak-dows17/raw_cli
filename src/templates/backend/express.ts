import type { ProjectBuilder } from "../builder.js";
import type { BackendContext } from "./common.js";

export function addExpressBackend(builder: ProjectBuilder, ctx: BackendContext): void {
  builder.addPackage({
    dependencies: {
      express: "^5.1.0",
      cors: "^2.8.5",
      helmet: "^8.1.0",
      "cookie-parser": "^1.4.7",
      ...(ctx.uploads ? { multer: "^2.0.2" } : {}),
    },
    devDependencies: {
      "@types/express": "^5.0.0",
      "@types/cors": "^2.8.19",
      "@types/cookie-parser": "^1.4.9",
      ...(ctx.uploads ? { "@types/multer": "^2.0.0" } : {}),
    },
  });

  builder.addFile("src/http/app.ts", expressApp(ctx));
  builder.addFile("src/server.ts", expressServer(ctx));
  if (ctx.auth) builder.addFile("src/http/routes/auth.ts", expressAuthRoutes());
  if (ctx.rawly) builder.addFile("src/http/routes/rawly.ts", expressRawlyRoutes());
  if (ctx.uploads) builder.addFile("src/http/routes/uploads.ts", expressUploadRoutes());
}

function expressApp(ctx: BackendContext): string {
  const imports = [
    'import express from "express";',
    'import cors from "cors";',
    'import helmet from "helmet";',
    'import cookieParser from "cookie-parser";',
    'import { env } from "../config/env.js";',
    'import { featureRoutes } from "../features/index.js";',
    'import { errorHandler, notFound, requestId } from "./middleware.js";',
  ];
  if (ctx.auth) imports.push('import { authRoutes } from "./routes/auth.js";');
  if (ctx.rawly) imports.push('import { rawlyRoutes } from "./routes/rawly.js";');
  if (ctx.uploads) imports.push('import { uploadRoutes } from "./routes/uploads.js";');

  const routes = [
    '  app.get("/health", (_req, res) => res.json({ ok: true }));',
    ctx.auth ? '  app.use("/api/auth", authRoutes);' : "",
    ctx.rawly ? '  app.use("/api/rawly", rawlyRoutes);' : "",
    ctx.uploads ? '  app.use("/api/uploads", uploadRoutes);' : "",
    '  app.use("/api", featureRoutes);',
  ]
    .filter(Boolean)
    .join("\n");

  return `${imports.join("\n")}

export function createApp(): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN.split(","), credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(requestId);
${ctx.uploads ? '  app.use("/uploads", express.static("uploads"));\n' : ""}
  // raw:route-mounts
${routes}
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
`;
}

function expressServer(ctx: BackendContext): string {
  const imports = [
    'import { createApp } from "./http/app.js";',
    'import { env } from "./config/env.js";',
  ];
  if (ctx.rawlib) imports.push('import { db } from "./infrastructure/db.js";');

  return `${imports.join("\n")}

const app = createApp();
const server = app.listen(env.PORT, () => {
  console.log(\`[${ctx.name}] listening on http://localhost:\${env.PORT}\`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(\`[${ctx.name}] \${signal} received, shutting down\`);
  server.close(async () => {
${ctx.rawlib ? "    await db.close();\n" : ""}    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
`;
}

export function expressAuthRoutes(): string {
  return `import { Router } from "express";
import { z } from "zod";
import { auth } from "../../infrastructure/auth.js";
import { AppError } from "../../domain/errors.js";
import { authenticate } from "../middleware.js";

export const authRoutes = Router();

const registerSchema = z.object({
  email: z.string().email(),
  username: z.string().min(3).max(32),
  password: z.string().min(8).max(1024),
});

const loginSchema = z.object({
  identifier: z.string().min(1),
  password: z.string().min(1),
});

const ACCESS_COOKIE = "raw_at";
const REFRESH_COOKIE = "raw_rt";

function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds * 1000,
  };
}

function setSessionCookies(
  res: import("express").Response,
  tokens: { accessToken: string; refreshToken: string; accessExpiresAt: string },
): void {
  const accessMaxAge = Math.max(1, Math.floor((Date.parse(tokens.accessExpiresAt) - Date.now()) / 1000));
  res.cookie(ACCESS_COOKIE, tokens.accessToken, cookieOptions(accessMaxAge));
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, cookieOptions(60 * 60 * 24 * 30));
}

authRoutes.post("/register", async (req, res, next) => {
  try {
    const input = registerSchema.parse(req.body);
    const result = await auth.register(input);
    if (!result.ok) throw new AppError(400, result.error.code, result.error.message);
    setSessionCookies(res, result.data);
    res.status(201).json({ user: result.data.user });
  } catch (error) {
    next(error);
  }
});

authRoutes.post("/login", async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const result = await auth.login.password(input);
    if (!result.ok) throw new AppError(401, result.error.code, result.error.message);
    setSessionCookies(res, result.data);
    res.json({ user: result.data.user });
  } catch (error) {
    next(error);
  }
});

authRoutes.post("/refresh", async (req, res, next) => {
  try {
    const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!refreshToken) throw new AppError(401, "UNAUTHORIZED", "Missing refresh token");
    const result = await auth.refresh({ refreshToken });
    if (!result.ok) throw new AppError(401, result.error.code, result.error.message);
    setSessionCookies(res, result.data);
    res.json({ user: result.data.user });
  } catch (error) {
    next(error);
  }
});

authRoutes.post("/logout", async (req, res, next) => {
  try {
    const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (refreshToken) await auth.logout({ refreshToken });
    res.clearCookie(ACCESS_COOKIE, { path: "/" });
    res.clearCookie(REFRESH_COOKIE, { path: "/" });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

authRoutes.get("/me", authenticate, (req, res) => {
  res.json({ user: req.user });
});
`;
}

export function expressRawlyRoutes(): string {
  return `import { Router } from "express";
import { rawly } from "../../infrastructure/rawly.js";

export const rawlyRoutes = Router();

rawlyRoutes.post("/", async (req, res, next) => {
  try {
    const snapshot = await rawly.run(req.body?.intents, {
      accessToken: req.cookies?.raw_at,
      refreshToken: req.cookies?.raw_rt,
      request: { headers: req.headers, cookies: req.cookies, ip: req.ip },
    });
    res.json(snapshot);
  } catch (error) {
    next(error);
  }
});
`;
}

function expressUploadRoutes(): string {
  return `import { randomUUID } from "node:crypto";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { authenticate } from "../middleware.js";

const storage = multer.diskStorage({
  destination: "uploads",
  filename: (_req, file, callback) => {
    callback(null, \`\${randomUUID()}\${path.extname(file.originalname)}\`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    callback(null, file.mimetype.startsWith("image/"));
  },
});

export const uploadRoutes = Router();

uploadRoutes.post("/", authenticate, upload.single("file"), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: { code: "NO_FILE", message: "Expected an image in the file field" } });
    return;
  }
  res.status(201).json({
    id: req.file.filename,
    url: \`/uploads/\${req.file.filename}\`,
    mime: req.file.mimetype,
    size: req.file.size,
  });
});
`;
}
