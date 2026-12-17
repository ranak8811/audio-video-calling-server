# Audio-Video Calling Platform — Server

A production-oriented modular monolith backend for real-time 1-to-1 audio and video calling, built with **NestJS 11**, **TypeScript**, **Prisma 7** (`@prisma/adapter-pg`), **Neon Serverless PostgreSQL**, **Socket.IO**, and **Agora (`agora-token`)**.

- **Live Frontend (Vercel):** [https://audio-video-calling-client.vercel.app](https://audio-video-calling-client.vercel.app)
- **Client Repository:** [audio-video-calling-client](https://github.com/ranak8811/audio-video-calling-client)

---

## Architecture & Responsibilities

The backend acts as the **single source of truth** across three strictly separated planes:

1. **REST API (`/api`)**: User registration, login, `httpOnly` refresh token rotation, logout, user search, personal call history, and server-side Agora RTC token issuance.
2. **Socket.IO WebSocket Gateway**: JWT-authenticated handshakes, multi-tab in-memory presence (`Map<userId, Set<socketId>>`), and call signaling (`call:initiate`, `call:accept`, `call:reject`, `call:end`, `call:missed`).
3. **Media Plane (Agora Cloud)**: Audio/video streams flow directly between browsers via Agora; the server only mints short-lived `RtcRole.PUBLISHER` tokens after verifying call participation and `ACCEPTED` status.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | NestJS 11, TypeScript (strict) |
| Database & ORM | Neon Serverless PostgreSQL, Prisma 7 (`@prisma/adapter-pg`, `pg`) |
| Authentication | `@nestjs/jwt`, `bcrypt` (10 rounds), SHA-256 hashed refresh tokens |
| Rate Limiting | `@nestjs/throttler` (100 req/min global, 5 req/min on `/auth/register` & `/auth/login`) |
| Real-Time Signaling | `@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io` |
| Agora Token Minting | `agora-token` (`RtcTokenBuilder.buildTokenWithUid`) |
| Testing | Jest, `@nestjs/testing`, Supertest, `socket.io-client` |
| Package Manager | `pnpm` |
| Deployment | Render (`render.yaml`) |

---

## Project Structure

```
src/
├── main.ts                                 # Global /api prefix, CORS, cookie-parser, ValidationPipe, HttpExceptionFilter
├── app.module.ts                           # Root module & global ThrottlerGuard
├── common/
│   ├── decorators/current-user.decorator.ts
│   └── filters/http-exception.filter.ts    # Standardized API error envelope
├── prisma/
│   ├── prisma.module.ts
│   └── prisma.service.ts                   # Prisma 7 + PrismaPg adapter lifecycle
├── health/
│   └── health.controller.ts                # GET /api/health
├── auth/
│   ├── auth.controller.ts                  # register, login, refresh, logout, me
│   ├── auth.service.ts                     # bcrypt + JWT + refresh token rotation
│   ├── guards/jwt-auth.guard.ts
│   └── dto/
├── users/
│   ├── users.controller.ts                 # GET /api/users?search=
│   └── users.service.ts                    # Self-exclusion & live isOnline hydration
├── presence/
│   └── presence.service.ts                 # Multi-tab Map<userId, Set<socketId>>
├── calls/
│   ├── calls.controller.ts                 # GET /api/calls/history, POST /api/calls/:id/agora-token
│   ├── calls.service.ts                    # 7-state call machine, 30s missed timer, 5s disconnect grace
│   └── agora.service.ts                    # Server-side Agora RTC token builder
└── signaling/
    └── signaling.gateway.ts                # JWT WebSocket gateway & call:* handlers
```

---

## API & WebSocket Reference

### REST Endpoints

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Database connectivity health check |
| `POST` | `/api/auth/register` | Public | Register user, return access JWT + set `httpOnly` refresh cookie |
| `POST` | `/api/auth/login` | Public | Verify credentials, return access JWT + set `httpOnly` refresh cookie |
| `POST` | `/api/auth/refresh` | Cookie | Rotate refresh token and issue fresh access JWT |
| `POST` | `/api/auth/logout` | Cookie | Revoke refresh token in DB and clear cookie |
| `GET` | `/api/auth/me` | Bearer JWT | Return authenticated user profile |
| `GET` | `/api/users?search=` | Bearer JWT | List other users with live `isOnline` status |
| `POST` | `/api/calls/:id/agora-token` | Bearer JWT | Mint Agora RTC token (`403` non-participant, `409` not `ACCEPTED`) |
| `GET` | `/api/calls/history?page=1&limit=20` | Bearer JWT | Paginated personal call history |

### Socket.IO Events

- **Handshake:** `auth: { token: "<accessToken>" }` (unauthenticated sockets are disconnected immediately).
- **Client → Server (with Acknowledgements):** `call:initiate`, `call:accept`, `call:reject`, `call:end`.
- **Server → Client:** `presence:update`, `call:incoming`, `call:ringing`, `call:accepted`, `call:rejected`, `call:ended`, `call:missed`.

---

## Getting Started

### Prerequisites

- Node.js `>= 20 LTS`
- `pnpm` (`>= 9`)
- Neon PostgreSQL database (pooled `DATABASE_URL` and unpooled `DIRECT_URL`)
- Agora App ID & Primary Certificate (Secured Mode)

### 1. Install Dependencies & Generate Prisma Client

```bash
pnpm install
pnpm prisma generate
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

```env
NODE_ENV=development
PORT=4000
FRONTEND_URL=http://localhost:3000

DATABASE_URL="postgresql://USER:PASSWORD@EP-HOST-pooler.REGION.aws.neon.tech/DBNAME?sslmode=require"
DIRECT_URL="postgresql://USER:PASSWORD@EP-HOST.REGION.aws.neon.tech/DBNAME?sslmode=require"

JWT_ACCESS_SECRET="replace-with-strong-access-secret"
JWT_REFRESH_SECRET="replace-with-strong-refresh-secret"
JWT_ACCESS_EXPIRES_IN="15m"
JWT_REFRESH_EXPIRES_IN="7d"

AGORA_APP_ID="your-agora-app-id"
AGORA_APP_CERTIFICATE="your-agora-app-certificate"
CALL_RING_TIMEOUT_MS=30000
```

### 3. Run Database Migrations & Start Server

```bash
pnpm prisma migrate deploy
pnpm start:dev
```

---

## Available Scripts

| Script | Description |
|---|---|
| `pnpm start:dev` | Start NestJS in watch mode |
| `pnpm build` | Compile TypeScript to `dist/src/main.js` |
| `pnpm start:prod` | Run compiled production server (`node dist/src/main`) |
| `pnpm test` | Run Jest unit tests |
| `pnpm test:e2e` | Run Jest + Supertest + Socket.IO integration tests against Neon |

---

## Deployment (Render)

Configured via `render.yaml`:

- **Build Command:** `pnpm install --frozen-lockfile && pnpm prisma generate && pnpm build`
- **Start Command:** `pnpm prisma migrate deploy && pnpm start:prod`
- **Health Check Path:** `/api/health`
- **Important:** Set `FRONTEND_URL=https://audio-video-calling-client.vercel.app` (no trailing slash) so CORS and `SameSite=None; Secure` refresh cookies work across Vercel and Render. Render **Starter** plan is recommended for external testing to prevent 15-minute idle sleep and in-memory presence resets.
