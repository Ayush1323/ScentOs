# ADR-004: Dependency version choices
Status: accepted (2026-12-18)
- Node 26 (installed); TypeScript 5.9 for backend packages (decorator metadata for NestJS); TypeScript 6 in the mobile app per the Expo SDK 58 template.
- NestJS 11 (stable line). 12.x was released 2026-12-16 and is too new to adopt.
- Prisma 6.19. 7.x requires the driver-adapter migration and 8.x is a release candidate.
- Zod 3.25 (shared between API and mobile).
- Expo SDK 58 / RN 0.88 / React 19.3 (latest SDK, as recommended by `create-expo-app`).
- Aedes 2 (ESM). It loads via Node's `require(esm)`; tests run the broker as a child process because Jest cannot load ESM.
