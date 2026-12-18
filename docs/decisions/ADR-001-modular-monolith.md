# ADR-001: Modular monolith backend
Status: accepted (2026-12-18)
The API is a single NestJS application with feature folders. Background workers (scheduler, command sweeper, maintenance reminders) run in-process. This is the simplest deployable unit for a ₹0 local-first budget. Boundaries are kept clean so a module can be extracted later if load requires it.
