# codemap

Generated 2026-12-23T10:23:15Z · schema codemap/1 · 20 files

## Contracts

| type | count |
| --- | --- |
| service | 5 |
| route | 5 |
| topic | 2 |
| env | 5 |
| package | 1 |

## Evidence

| class | edges |
| --- | --- |
| static | 13 |
| inferred | 2 |
| tested | 0 |
| observed | 0 |

## accounting

| consumes | published by |
| --- | --- |
| `order.placed` (static) | checkout (inferred) |

## checkout

| route | evidence of callers |
| --- | --- |
| `POST /api/v1/orders` | web (static) |

| publishes | consumed by |
| --- | --- |
| `order.placed` (inferred) | accounting (static) |

| env | reads | sets |
| --- | --- | --- |
| `KAFKA_BROKERS` | no | yes |
| `PAYMENTS_URL` | yes | yes |
| `RETRY_LIMIT` | no | yes |

Imports: `@acme/shared`

## email

| publishes | consumed by |
| --- | --- |
| `email.queued` (static) | email (static) |

| consumes | published by |
| --- | --- |
| `email.queued` (static) | email (static) |

## payments

| route | evidence of callers |
| --- | --- |
| `GET /health` | none in scanned repos |
| `POST /api/payments/charge` | checkout (inferred) |

| env | reads | sets |
| --- | --- | --- |
| `DB_URL` | yes | yes |

## web

| route | evidence of callers |
| --- | --- |
| `GET /health` | none in scanned repos |
| `POST /orders` | none in scanned repos |

| env | reads | sets |
| --- | --- | --- |
| `CHECKOUT_URL` | yes | yes |

## Findings

- **warn** DB_URL has conflicting defaults — postgres://localhost/payments vs postgres://payments-db/payments
- **info** KAFKA_BROKERS is defined but never read — set in config but no code reads it
- **info** RETRY_LIMIT is defined but never read — set in config but no code reads it
- **info** GET /health has no callers — no service in the scanned repos calls this route
- **info** POST /orders has no callers — no service in the scanned repos calls this route
- **info** GET /health has no callers — no service in the scanned repos calls this route

