# Add retry logic to the webhook dispatcher (t-cc02)

## Meta
- added: 2026-07-07
- complexity-groomer: medium (S)

## Problem

Failed webhook deliveries are dropped on the first error.

## Description

Retries for failed webhook deliveries.

## Goals

- A failed delivery is retried with exponential backoff before it is dropped.

## Approach

**Touch points**

- `src/dispatch.ts`, `deliver`: wrap the send in the retry helper.

### Watch out

The metrics counter is persisted; keep its name.

```ts
await retry(() => send(event), { attempts: 5 });
```

## Worklog
- 2026-07-08 groomed

## Delivered

Added exponential backoff.
