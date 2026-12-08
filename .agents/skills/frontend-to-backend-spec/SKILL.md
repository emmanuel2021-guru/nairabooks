---
name: frontend-to-backend-spec
description: >-
  Use this skill whenever the user asks to scan an existing frontend codebase, reverse-engineer backend requirements, or run @ScanFrontend to generate an in-depth backend specification (database DDL, REST API contracts, domain invariants, and vertical slices).
---
# Frontend-to-Backend Reverse Engineering Spec (`frontend-to-backend-spec`)

Scan an existing frontend codebase (React, Next.js, Vue, Svelte, Angular, or static HTML/JS), reverse-engineer every backend requirement down to the minute detail, and generate an exhaustive backend implementation specification in `docs/BACKEND_SPEC.md`.

## When to Use This Skill
- The user asks: *"Can the AI scan my existing frontend and document what backend to build?"*
- The user invokes `@ScanFrontend [path]` or `@ReverseEngineerBackend [path]`.
- An existing frontend exists (e.g., `frontend/`, `client/`, `src/`) and the team needs to know the exact database schema, API contracts, domain calculations, and business invariants before writing backend code.

---

## Instructions

### Step 1: Run the Frontend Scanner Script
Execute the bundled AST and heuristic scanner:
```bash
python scripts/scan_frontend.py --frontend <path-to-frontend> --output docs/BACKEND_SPEC.md
```
*If no path is specified, inspect the repository for `frontend/`, `client/`, `web/`, or `src/`.*

The scanner inspects 6 structural frontend layers:
1. **Route Topology:** Page files, dynamic URL parameters (`[id]`, `:slug`), and nested navigation.
2. **Network Call Sites:** `fetch`, `axios`, `useQuery`, `useSWR`, `$fetch`, and API clients to extract target endpoints and HTTP methods.
3. **Forms & Input Schemas:** Form elements (`<input name="...">`, `<select>`) and Zod/Yup client validation schemas to deduce exact table columns, data types, and required constraints.
4. **Action Triggers & State Transitions:** Button labels and click handlers (e.g., *"Post Entry"*, *"Void Invoice"*, *"Submit Order"*) mapping to mutating state machines.
5. **Data Grids & Table Views:** Table headers (`<th>`, TanStack Table columns) and filter bars mapping to search, pagination, and database indexing requirements.
6. **Mock Data Fixtures:** Hardcoded JSON arrays and mock handlers inferring exact relational data shapes and response DTOs.

---

### Step 2: Enrich & Validate the Specification in `docs/BACKEND_SPEC.md`
Verify that `docs/BACKEND_SPEC.md` includes the following 6 mandatory sections:

1. **Executive Architecture Diagram:**
   - Mermaid diagram connecting the Existing Frontend $\to$ API Gateway / Auth Guard $\to$ Domain Services $\to$ Relational DB + Async Job Worker.
2. **Relational Database Model (DDL SQL):**
   - Tables with UUID primary keys, multi-tenant `organization_id` foreign keys, and audit timestamps.
   - Exact column types (e.g., `NUMERIC(14, 2)` or integer cents for monetary values, never floating-point; `TIMESTAMPTZ` for dates).
   - Foreign keys with `ON DELETE CASCADE` or `RESTRICT`.
   - Essential composite indexes for frequently filtered UI table columns.
3. **Exhaustive REST API Contracts:**
   - Table covering every detected route: `Method`, `Path`, `Query / Request Payload Schema`, `Response DTO`, and `Status Codes` (`200`, `201`, `400`, `401`, `404`, `422`).
4. **Domain Invariants & Business Logic:**
   - Calculations and hard invariants derived from UI business rules (e.g., input integrity, tenant isolation, status transition guards, idempotency keys, state machine lifecycle rules).
5. **Async Workers & Background Queues:**
   - Background jobs indicated by UI interactions (e.g., PDF report export, webhook dispatch, bulk CSV import, email notifications).
6. **Vertical Slice Implementation Roadmap:**
   - Ordered, test-driven slices (Slice 1: Auth & Schema $\to$ Slice 2: Core Domain Logic $\to$ Slice 3: CRUD Endpoints $\to$ Slice 4: Reports $\to$ Slice 5: Async Jobs).

---

### Step 3: Present Summary to User & Transition to Build
1. Provide the user with a concise summary in plain English showing:
   - Discovered pages, forms, and network endpoints.
   - Core database tables inferred from the UI.
   - Critical domain rules identified.
2. Offer to lock backend skills and begin Slice 1:
   ```text
   Ready to start building Slice 1?
   Type: @LoadPreset backend-tdd
   Or:   @LoadSkills conductor tdd-orchestrator postgresql-schema-design
   ```
