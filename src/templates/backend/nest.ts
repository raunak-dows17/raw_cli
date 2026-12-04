import type { ProjectBuilder } from "../builder.js";
import type { BackendContext } from "./common.js";

export function addNestBackend(builder: ProjectBuilder, ctx: BackendContext): void {
  builder.addPackage({
    dependencies: {
      "@nestjs/common": "^11.0.0",
      "@nestjs/core": "^11.0.0",
      "@nestjs/platform-express": "^11.0.0",
      "reflect-metadata": "^0.2.2",
      rxjs: "^7.8.1",
      "cookie-parser": "^1.4.7",
    },
    devDependencies: {
      "@types/express": "^5.0.0",
      "@types/cookie-parser": "^1.4.9",
    },
  });

  builder.addFile("tsconfig.json", nestTsconfig());
  builder.addFile("src/main.ts", nestMain(ctx));
  builder.addFile("src/app.module.ts", nestAppModule(ctx));
  builder.addFile("src/app.controller.ts", nestAppController());
  builder.addFile("src/app.service.ts", nestAppService(ctx));
  if (ctx.auth) {
    builder.addFile("src/auth/auth.module.ts", nestAuthModule());
    builder.addFile("src/auth/auth.controller.ts", nestAuthController());
    builder.addFile("src/auth/auth.service.ts", nestAuthService());
    builder.addFile("src/auth/auth.guard.ts", nestAuthGuard());
  }
  if (ctx.rawly) {
    builder.addFile("src/rawly/rawly.module.ts", nestRawlyModule());
    builder.addFile("src/rawly/rawly.controller.ts", nestRawlyController());
  }
  if (ctx.uploads) {
    builder.addFile("src/uploads/uploads.module.ts", nestUploadsModule());
    builder.addFile("src/uploads/uploads.controller.ts", nestUploadsController());
  }
}

function nestTsconfig(): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2023",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        lib: ["ES2023"],
        outDir: "dist",
        rootDir: "src",
        strict: true,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        esModuleInterop: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
        sourceMap: true,
        types: ["node"],
      },
      include: ["src/**/*.ts"],
      exclude: ["node_modules", "dist", "tests"],
    },
    null,
    2,
  )}\n`;
}

function nestMain(ctx: BackendContext): string {
  return `import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module.js";
import { env } from "./config/env.js";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.use(cookieParser());
  app.enableCors({ origin: env.WEB_ORIGIN.split(","), credentials: true });
  await app.listen(env.PORT);
  console.log(\`[${ctx.name}] listening on http://localhost:\${env.PORT}\`);
}

void bootstrap();
`;
}

function nestAppModule(ctx: BackendContext): string {
  const imports = [
    'import { Module } from "@nestjs/common";',
    'import { AppController } from "./app.controller.js";',
    'import { AppService } from "./app.service.js";',
  ];
  const moduleImports: string[] = [];
  if (ctx.auth) {
    imports.push('import { AuthModule } from "./auth/auth.module.js";');
    moduleImports.push("AuthModule");
  }
  if (ctx.rawly) {
    imports.push('import { RawlyModule } from "./rawly/rawly.module.js";');
    moduleImports.push("RawlyModule");
  }
  if (ctx.uploads) {
    imports.push('import { UploadsModule } from "./uploads/uploads.module.js";');
    moduleImports.push("UploadsModule");
  }

  return `${imports.join("\n")}
// raw:feature-imports

@Module({
  imports: [
${moduleImports.map((name) => `    ${name},\n`).join("")}    // raw:feature-modules
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
`;
}

function nestAppController(): string {
  return `import { Controller, Get } from "@nestjs/common";

@Controller()
export class AppController {
  @Get("health")
  health() {
    return { ok: true };
  }
}
`;
}

function nestAppService(ctx: BackendContext): string {
  return `import { Injectable } from "@nestjs/common";

@Injectable()
export class AppService {
  name(): string {
    return "${ctx.name}";
  }
}
`;
}

export function nestAuthModule(): string {
  return `import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { AuthGuard } from "./auth.guard.js";

@Module({
  controllers: [AuthController],
  providers: [AuthService, AuthGuard],
  exports: [AuthGuard],
})
export class AuthModule {}
`;
}

export function nestAuthService(): string {
  return `import { Injectable } from "@nestjs/common";
import { auth } from "../infrastructure/auth.js";

@Injectable()
export class AuthService {
  readonly engine = auth;
}
`;
}

export function nestAuthController(): string {
  return `import { Body, Controller, Get, Post, Req, Res, UnauthorizedException } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuthService } from "./auth.service.js";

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

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private setCookies(res: Response, data: { accessToken: string; refreshToken: string; accessExpiresAt: string }) {
    const accessMaxAge = Math.max(1, Math.floor((Date.parse(data.accessExpiresAt) - Date.now()) / 1000));
    const options = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/",
    };
    res.cookie(ACCESS_COOKIE, data.accessToken, { ...options, maxAge: accessMaxAge * 1000 });
    res.cookie(REFRESH_COOKIE, data.refreshToken, { ...options, maxAge: 30 * 24 * 60 * 60 * 1000 });
  }

  @Post("register")
  async register(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = registerSchema.parse(body);
    const result = await this.authService.engine.register(input);
    if (!result.ok) throw new UnauthorizedException(result.error.message);
    this.setCookies(res, result.data);
    return { user: result.data.user };
  }

  @Post("login")
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = loginSchema.parse(body);
    const result = await this.authService.engine.login.password(input);
    if (!result.ok) throw new UnauthorizedException(result.error.message);
    this.setCookies(res, result.data);
    return { user: result.data.user };
  }

  @Post("refresh")
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!refreshToken) throw new UnauthorizedException("Missing refresh token");
    const result = await this.authService.engine.refresh({ refreshToken });
    if (!result.ok) throw new UnauthorizedException(result.error.message);
    this.setCookies(res, result.data);
    return { user: result.data.user };
  }

  @Post("logout")
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (refreshToken) await this.authService.engine.logout({ refreshToken });
    res.clearCookie(ACCESS_COOKIE, { path: "/" });
    res.clearCookie(REFRESH_COOKIE, { path: "/" });
    return { ok: true };
  }

  @Get("me")
  async me(@Req() req: Request) {
    const token = req.cookies?.[ACCESS_COOKIE] as string | undefined;
    if (!token) throw new UnauthorizedException("Sign in to continue");
    const result = await this.authService.engine.verify({ accessToken: token });
    if (!result.ok) throw new UnauthorizedException(result.error.message);
    return { user: result.data.user };
  }
}
`;
}

export function nestAuthGuard(): string {
  return `import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { auth } from "../infrastructure/auth.js";

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = request.cookies?.raw_at as string | undefined;
    if (!token) throw new UnauthorizedException("Sign in to continue");
    const result = await auth.verify({ accessToken: token });
    if (!result.ok) throw new UnauthorizedException(result.error.message);
    (request as Request & { user?: unknown }).user = result.data.user;
    return true;
  }
}
`;
}

export function nestRawlyModule(): string {
  return `import { Module } from "@nestjs/common";
import { RawlyController } from "./rawly.controller.js";

@Module({
  controllers: [RawlyController],
})
export class RawlyModule {}
`;
}

export function nestRawlyController(): string {
  return `import { Body, Controller, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import type { Intent } from "raw_lib/rawly";
import { rawly } from "../infrastructure/rawly.js";

@Controller("rawly")
export class RawlyController {
  @Post()
  async run(@Body() body: { intents?: Intent[] }, @Req() req: Request) {
    return rawly.run(body.intents ?? [], {
      accessToken: req.cookies?.raw_at as string | undefined,
      refreshToken: req.cookies?.raw_rt as string | undefined,
      request: { headers: req.headers, cookies: req.cookies, ip: req.ip },
    });
  }
}
`;
}

export function nestUploadsModule(): string {
  return `import { Module } from "@nestjs/common";
import { UploadsController } from "./uploads.controller.js";

@Module({
  controllers: [UploadsController],
})
export class UploadsModule {}
`;
}

export function nestUploadsController(): string {
  return `import { randomUUID } from "node:crypto";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import {
  BadRequestException,
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { AuthGuard } from "../auth/auth.guard.js";

type UploadedImage = { originalname: string; mimetype: string; buffer: Buffer };

@Controller("uploads")
@UseGuards(AuthGuard)
export class UploadsController {
  @Post()
  @UseInterceptors(FileInterceptor("file"))
  async upload(@UploadedFile() file?: UploadedImage) {
    if (!file) throw new BadRequestException("Expected an image in the file field");
    if (!file.mimetype.startsWith("image/")) {
      throw new BadRequestException("Only images are allowed");
    }

    const filename = \`\${randomUUID()}\${path.extname(file.originalname)}\`;
    await mkdir("uploads", { recursive: true });
    await writeFile(path.join("uploads", filename), file.buffer);
    return { id: filename, url: \`/uploads/\${filename}\`, mime: file.mimetype };
  }
}
`;
}
