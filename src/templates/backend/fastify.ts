import type { ProjectBuilder } from "../builder.js";
import type { BackendContext } from "./common.js";

export function addFastifyBackend(builder: ProjectBuilder, ctx: BackendContext): void {
  builder.addPackage({
    dependencies: {
      fastify: "^5.0.0",
      "@fastify/cors": "^11.0.0",
      "@fastify/helmet": "^13.0.0",
      "@fastify/cookie": "^11.0.0",
      ...(ctx.uploads ? { "@fastify/multipart": "^9.0.0" } : {}),
    },
  });

  builder.addFile("src/http/app.ts", fastifyApp(ctx));
  builder.addFile("src/server.ts", fastifyServer(ctx));
  if (ctx.auth) builder.addFile("src/http/routes/auth.ts", fastifyAuthRoutes());
  if (ctx.rawly) builder.addFile("src/http/routes/rawly.ts", fastifyRawlyRoutes());
  if (ctx.uploads) builder.addFile("src/http/routes/uploads.ts", fastifyUploadRoutes());
}

function fastifyApp(ctx: BackendContext): string {
  const imports = [
    'import Fastify, { type FastifyInstance } from "fastify";',
    'import cors from "@fastify/cors";',
    'import helmet from "@fastify/helmet";',
    'import cookie from "@fastify/cookie";',
    'import { env } from "../config/env.js";',
    'import { featureRoutes } from "../features/index.js";',
  ];
  if (ctx.auth) imports.push('import { authRoutes } from "./routes/auth.js";');
  if (ctx.rawly) imports.push('import { rawlyRoutes } from "./routes/rawly.js";');
  if (ctx.uploads) imports.push('import { uploadRoutes } from "./routes/uploads.js";');

  const registrations = [
    ctx.auth ? '  await app.register(authRoutes, { prefix: "/api/auth" });' : "",
    ctx.rawly ? '  await app.register(rawlyRoutes, { prefix: "/api/rawly" });' : "",
    ctx.uploads ? '  await app.register(uploadRoutes, { prefix: "/api/uploads" });' : "",
    '  await app.register(featureRoutes, { prefix: "/api" });',
  ]
    .filter(Boolean)
    .join("\n");

  return `${imports.join("\n")}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  await app.register(helmet);
  await app.register(cors, { origin: env.WEB_ORIGIN.split(","), credentials: true });
  await app.register(cookie);
${ctx.uploads ? '  await app.register(import("@fastify/multipart"));\n' : ""}
  app.get("/health", async () => ({ ok: true }));
  // raw:route-mounts
${registrations}
  return app;
}
`;
}

function fastifyServer(ctx: BackendContext): string {
  const imports = [
    'import { buildApp } from "./http/app.js";',
    'import { env } from "./config/env.js";',
  ];
  if (ctx.rawlib) imports.push('import { db } from "./infrastructure/db.js";');

  return `${imports.join("\n")}

const app = await buildApp();

try {
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  console.log(\`[${ctx.name}] listening on http://localhost:\${env.PORT}\`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

async function shutdown(signal: string): Promise<void> {
  console.log(\`[${ctx.name}] \${signal} received, shutting down\`);
  await app.close();
${ctx.rawlib ? "  await db.close();\n" : ""}  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
`;
}

export function fastifyAuthRoutes(): string {
  return `import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { auth } from "../../infrastructure/auth.js";
import { AppError } from "../../domain/errors.js";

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
    maxAge: maxAgeSeconds,
  };
}

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post("/register", async (request, reply) => {
    const input = registerSchema.parse(request.body);
    const result = await auth.register(input);
    if (!result.ok) throw new AppError(400, result.error.code, result.error.message);
    const accessMaxAge = Math.max(1, Math.floor((Date.parse(result.data.accessExpiresAt) - Date.now()) / 1000));
    reply.setCookie(ACCESS_COOKIE, result.data.accessToken, cookieOptions(accessMaxAge));
    reply.setCookie(REFRESH_COOKIE, result.data.refreshToken, cookieOptions(60 * 60 * 24 * 30));
    reply.status(201).send({ user: result.data.user });
  });

  app.post("/login", async (request, reply) => {
    const input = loginSchema.parse(request.body);
    const result = await auth.login.password(input);
    if (!result.ok) throw new AppError(401, result.error.code, result.error.message);
    const accessMaxAge = Math.max(1, Math.floor((Date.parse(result.data.accessExpiresAt) - Date.now()) / 1000));
    reply.setCookie(ACCESS_COOKIE, result.data.accessToken, cookieOptions(accessMaxAge));
    reply.setCookie(REFRESH_COOKIE, result.data.refreshToken, cookieOptions(60 * 60 * 24 * 30));
    reply.send({ user: result.data.user });
  });

  app.post("/refresh", async (request, reply) => {
    const refreshToken = request.cookies[REFRESH_COOKIE];
    if (!refreshToken) throw new AppError(401, "UNAUTHORIZED", "Missing refresh token");
    const result = await auth.refresh({ refreshToken });
    if (!result.ok) throw new AppError(401, result.error.code, result.error.message);
    const accessMaxAge = Math.max(1, Math.floor((Date.parse(result.data.accessExpiresAt) - Date.now()) / 1000));
    reply.setCookie(ACCESS_COOKIE, result.data.accessToken, cookieOptions(accessMaxAge));
    reply.setCookie(REFRESH_COOKIE, result.data.refreshToken, cookieOptions(60 * 60 * 24 * 30));
    reply.send({ user: result.data.user });
  });

  app.post("/logout", async (request, reply) => {
    const refreshToken = request.cookies[REFRESH_COOKIE];
    if (refreshToken) await auth.logout({ refreshToken });
    reply.clearCookie(ACCESS_COOKIE, { path: "/" });
    reply.clearCookie(REFRESH_COOKIE, { path: "/" });
    reply.send({ ok: true });
  });

  app.get("/me", async (request, reply) => {
    const token = request.cookies[ACCESS_COOKIE];
    if (!token) throw new AppError(401, "UNAUTHORIZED", "Sign in to continue");
    const result = await auth.verify({ accessToken: token });
    if (!result.ok) throw new AppError(401, "UNAUTHORIZED", result.error.message);
    reply.send({ user: result.data.user });
  });
};
`;
}

export function fastifyRawlyRoutes(): string {
  return `import type { FastifyPluginAsync } from "fastify";
import type { Intent } from "raw_lib/rawly";
import { rawly } from "../../infrastructure/rawly.js";

export const rawlyRoutes: FastifyPluginAsync = async (app) => {
  app.post("/", async (request, reply) => {
    const body = request.body as { intents?: Intent[] } | undefined;
    const snapshot = await rawly.run(body?.intents ?? [], {
      accessToken: request.cookies.raw_at,
      refreshToken: request.cookies.raw_rt,
      request: { headers: request.headers, cookies: request.cookies, ip: request.ip },
    });
    reply.send(snapshot);
  });
};
`;
}

export function fastifyUploadRoutes(): string {
  return `import { randomUUID } from "node:crypto";
import path from "node:path";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { FastifyPluginAsync } from "fastify";
import "@fastify/multipart";
import { auth } from "../../infrastructure/auth.js";
import { AppError } from "../../domain/errors.js";

export const uploadRoutes: FastifyPluginAsync = async (app) => {
  app.post("/", async (request, reply) => {
    const token = request.cookies.raw_at;
    if (!token) throw new AppError(401, "UNAUTHORIZED", "Sign in to continue");
    const verified = await auth.verify({ accessToken: token });
    if (!verified.ok) throw new AppError(401, "UNAUTHORIZED", verified.error.message);

    const file = await request.file();
    if (!file) throw new AppError(400, "NO_FILE", "Expected a multipart file field");
    if (!file.mimetype.startsWith("image/")) {
      throw new AppError(400, "INVALID_FILE", "Only images are allowed");
    }

    const filename = \`\${randomUUID()}\${path.extname(file.filename)}\`;
    await pipeline(file.file, createWriteStream(\`uploads/\${filename}\`));
    reply.status(201).send({ id: filename, url: \`/uploads/\${filename}\`, mime: file.mimetype });
  });
};
`;
}
