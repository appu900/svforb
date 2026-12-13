# API handoff: <milestone id> — <title>

**Backend:** svforb | sv1 · **Built by:** Basir · **Date:** YYYY-MM-DD · **Gate:** passed (paste the summary line)
**Unblocks:** <frontend milestones, e.g. BA3, PF2> · **Swagger tag:** `savers-<area>`
**Fixtures:** `contracts/fixtures/<folder>/<files>.json` (regenerated this milestone)

## Run it locally
```bash
cd ~/Documents/saveful/svforb   # or sv1
docker compose up -d postgres-test redis && npm run savers:dev-fixtures && npm run start:dev
# Swagger: http://localhost:3000/api/docs
```
Test users (from dev fixtures, local only): <role → login>.

## Endpoints

### <METHOD> <path>
- **Who:** <roles / site scoping> · **Idempotency-Key:** required | not needed
- **Request**
```json
{ }
```
- **Response 200**
```json
{ }
```
- **Errors → what the screen shows**

| HTTP | code | When | Screen behaviour |
|---|---|---|---|
| 400 | `SAVERS_…` | … | inline message "…" (copy from design) |

## Events / live updates (if any)
| Channel | Name | Payload | When | Frontend action |
|---|---|---|---|---|

## Not ready yet / known limits
- …

## Changes to CONTRACT.md in this milestone
- none | list (already synced)
