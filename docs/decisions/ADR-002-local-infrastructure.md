# ADR-002: Local infrastructure without Docker
Status: accepted (2026-12-18)
Context: the development PC has no Docker, Homebrew, PostgreSQL or Mosquitto.
Decision:
- PostgreSQL 17 runs via the `embedded-postgres` npm package (official binaries) from `infrastructure/scripts/postgres.mjs`, with data in `.data/postgres`.
- The MQTT broker is `apps/broker` (Aedes). It enforces the same rules intended for Mosquitto: no anonymous access, a service account, and per-device credentials with the SPP/1 ACL checked against PostgreSQL.
- `infrastructure/docker/docker-compose.yml` with Eclipse Mosquitto is provided for machines that have Docker. Device-credential sync to Mosquitto needs mosquitto-go-auth (Postgres backend) or a password-file export; this is documented, not automated.
Consequence: identical behaviour locally. For production, Mosquitto with the go-auth plugin plus TLS is recommended.
