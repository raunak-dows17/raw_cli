import type { ProjectBuilder } from "../builder.js";
import type { BackendContext } from "./common.js";

export function addHonoBackend(builder: ProjectBuilder, ctx: BackendContext): void {
  builder.addPackage({
    dependencies: {
      hono: "^4.7.0",
      "@hono/node-server": "^1.13.0",
    },
  });

  builder.addFile("src/http/app.ts", honoApp(ctx));
  builder.addFile("src/server.ts", honoServer(ctx));
  if (ctx.auth) builder.addFile("src/http/routes/auth.ts", honoAuthRoutes());
  if (ctx.rawly) builder.addFile("src/http/routes/rawly.ts", honoRawlyRoutes());
  if (ctx.uploads) builder.addFile("src/http/routes/uploads.ts", honoUploadRoutes());
}

function honoApp(ctx: BackendContext): string {
  const imports = [
    'import { Hono } from "hono";',
    'import { cors } from "hono/cors";',
    'import { logger } from "hono/logger";',
    'import { secureHeaders } from "hono/secure-headers";',
    'import { env } from "../config/env.js";',
    'import { featureRoutes } from "../features/index.js";',
  ];
  if (ctx.auth) imports.push('import { authRoutes } from "./routes/auth.js";');
  if (ctx.rawly) imports.push('import { rawlyRoutes } from "./routes/rawly.js";');
  if (ctx.uploads) {
    imports.push('import { serveStatic } from "@hono/node-server/serve-static";');
    imports.push('import { uploadRoutes } from "./routes/uploads.js";');
  }

  const routes = [
    ctx.auth ? 'app.route("/api/auth", authRoutes);' : "",
    ctx.rawly ? 'app.route("/api/rawly", rawlyRoutes);' : "",
    ctx.uploads ? 'app.route("/api/uploads", uploadRoutes);' : "",
    ctx.uploads ? 'app.use("/uploads/*", serveStatic({ root: "./" }));' : "",
    'app.route("/api", featureRoutes);',
  ]
    .filter(Boolean)
    .join("\n");

  return `${imports.join("\n")}

export const app = new Hono();

app.use("*", logger());
app.use("*", secureHeaders());
app.use("*", cors({ origin: env.WEB_ORIGIN.split(","), credentials: true }));

app.get("/health", (c) => c.json({ ok: true }));
// raw:route-mounts
${routes}

app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: { code: "INTERNAL_ERROR", message: error.message } }, 500);
});
`;
}

function honoServer(ctx: BackendContext): string {
  const imports = [
    'import { serve } from "@hono/node-server";',
    'import { app } from "./http/app.js";',
    'import { env } from "./config/env.js";',
  ];
  if (ctx.rawlib) imports.push('import { db } from "./infrastructure/db.js";');

  return `${imports.join("\n")}

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(\`[${ctx.name}] listening on http://localhost:\${info.port}\`);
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

export function honoAuthRoutes(): string {
  return `import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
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
    sameSite: "Lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export const authRoutes = new Hono();

authRoutes.post("/register", async (c) => {
  const input = registerSchema.parse(await c.req.json());
  const result = await auth.register(input);
  if (!result.ok) throw new AppError(400, result.error.code, result.error.message);
  const accessMaxAge = Math.max(1, Math.floor((Date.parse(result.data.accessExpiresAt) - Date.now()) / 1000));
  setCookie(c, ACCESS_COOKIE, result.data.accessToken, cookieOptions(accessMaxAge));
  setCookie(c, REFRESH_COOKIE, result.data.refreshToken, cookieOptions(60 * 60 * 24 * 30));
  return c.json({ user: result.data.user }, 201);
});

authRoutes.post("/login", async (c) => {
  const input = loginSchema.parse(await c.req.json());
  const result = await auth.login.password(input);
  if (!result.ok) throw new AppError(401, result.error.code, result.error.message);
  const accessMaxAge = Math.max(1, Math.floor((Date.parse(result.data.accessExpiresAt) - Date.now()) / 1000));
  setCookie(c, ACCESS_COOKIE, result.data.accessToken, cookieOptions(accessMaxAge));
  setCookie(c, REFRESH_COOKIE, result.data.refreshToken, cookieOptions(60 * 60 * 24 * 30));
  return c.json({ user: result.data.user });
});

authRoutes.post("/refresh", async (c) => {
  const refreshToken = getCookie(c, REFRESH_COOKIE);
  if (!refreshToken) throw new AppError(401, "UNAUTHORIZED", "Missing refresh token");
  const result = await auth.refresh({ refreshToken });
  if (!result.ok) throw new AppError(401, result.error.code, result.error.message);
  const accessMaxAge = Math.max(1, Math.floor((Date.parse(result.data.accessExpiresAt) - Date.now()) / 1000));
  setCookie(c, ACCESS_COOKIE, result.data.accessToken, cookieOptions(accessMaxAge));
  setCookie(c, REFRESH_COOKIE, result.data.refreshToken, cookieOptions(60 * 60 * 24 * 30));
  return c.json({ user: result.data.user });
});

authRoutes.post("/logout", async (c) => {
  const refreshToken = getCookie(c, REFRESH_COOKIE);
  if (refreshToken) await auth.logout({ refreshToken });
  deleteCookie(c, ACCESS_COOKIE, { path: "/" });
  deleteCookie(c, REFRESH_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

authRoutes.get("/me", async (c) => {
  const token = getCookie(c, ACCESS_COOKIE);
  if (!token) throw new AppError(401, "UNAUTHORIZED", "Sign in to continue");
  const result = await auth.verify({ accessToken: token });
  if (!result.ok) throw new AppError(401, "UNAUTHORIZED", result.error.message);
  return c.json({ user: result.data.user });
});
`;
}

export function honoRawlyRoutes(): string {
  return `import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { Intent } from "raw_lib/rawly";
import { rawly } from "../../infrastructure/rawly.js";

export const rawlyRoutes = new Hono();

rawlyRoutes.post("/", async (c) => {
  const body = await c.req.json<{ intents?: Intent[] }>();
  const snapshot = await rawly.run(body.intents ?? [], {
    accessToken: getCookie(c, "raw_at"),
    refreshToken: getCookie(c, "raw_rt"),
    request: {
      headers: c.req.raw.headers,
      cookies: {
        raw_at: getCookie(c, "raw_at"),
        raw_rt: getCookie(c, "raw_rt"),
      },
      ip: c.req.header("x-forwarded-for"),
    },
  });
  return c.json(snapshot);
});
`;
}

export function honoUploadRoutes(): string {
  return `import { randomUUID } from "node:crypto";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { auth } from "../../infrastructure/auth.js";
import { AppError } from "../../domain/errors.js";

export const uploadRoutes = new Hono();

uploadRoutes.post("/", async (c) => {
  const token = getCookie(c, "raw_at");
  if (!token) throw new AppError(401, "UNAUTHORIZED", "Sign in to continue");
  const verified = await auth.verify({ accessToken: token });
  if (!verified.ok) throw new AppError(401, "UNAUTHORIZED", verified.error.message);

  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) throw new AppError(400, "NO_FILE", "Expected an image in the file field");
  if (!file.type.startsWith("image/")) throw new AppError(400, "INVALID_FILE", "Only images are allowed");

  const filename = \`\${randomUUID()}\${path.extname(file.name)}\`;
  await mkdir("uploads", { recursive: true });
  await writeFile(path.join("uploads", filename), Buffer.from(await file.arrayBuffer()));
  return c.json({ id: filename, url: \`/uploads/\${filename}\`, mime: file.type }, 201);
});
`;
}
