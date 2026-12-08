# NairaBooks workspace (`AGENTS.md`)

Lean always-on rules. The full kit version (stage pipeline, 128-skill matrix, per-turn HUD) is kept at
`docs/archive/AGENTS.full-2026-11-30.md`; open it only when asked to run the stage workflow.

## 1. How to work
1. **Plain-English requests:** if a request is rough, restate it as a 2–3 line brief before changing files.
2. **Read only what the task needs.** Do not read `docs/` at the start of every turn.
   - In a fresh chat, read `docs/SESSION_HANDOFF.md` once if you need to know where things stand.
   - `docs/STAGE_LOG.md` and `docs/DECISIONS.md` are large append-only logs: never read them in full.
     Use search or the last ~40 lines, and append new entries with a shell append.
3. **Docs when something ships** (not every turn): add one entry to `docs/STAGE_LOG.md`, an ADR to
   `docs/DECISIONS.md` if a design decision was made, and update `docs/CAPABILITIES.md` if what the app can do changed.
4. **Verify proportionately:** type-check and run the relevant tests (`cd web && npx tsc --noEmit -p .`,
   `npx vitest run <file>`). Run the full suite before a commit or PR.
5. **Screenshots are expensive:** take one viewport at a time and only of what changed; avoid full-page,
   multi-theme, multi-width sweeps unless the user asks for them.
6. **Commit or push only when asked.**

## 2. Project facts
- App: `web/` (Next.js 15 App Router, Tailwind tokens `--nb-*`, Vitest + jsdom). Python domain/API in `src/nairabooks/`.
- Design language: CRM-dashboard style (ADR-056, ADR-058). Shared parts in `web/src/components/workspace/DashboardKit.tsx`.
- Browser-scoped stores (localStorage/sessionStorage): components that read them during render must render after mount.

<!-- ACTIVE_MANDATORY_SKILLS_START -->
## 🔒 Active Mandatory Skills
*No specific mandatory skills are currently locked. The AI follows standard stage-by-stage workflow.*
<!-- ACTIVE_MANDATORY_SKILLS_END -->

## 3. Shortcuts (optional)
- **`1`**: run the next step from `docs/WORKFLOW_PLAN.md`
- **`@SaveContext`** / **`2`**: update `docs/STATE.md` and `docs/SESSION_HANDOFF.md` for a fresh chat
- **`@Status`** / **`3`**: summarise progress from `docs/STATE.md`
- **`@LoadSkills [names]`** / **`@UnloadSkills`** / **`@SkillStatus`**: `python scripts/manage_skills.py load|unload|status`
- **`@Verify`**: `python scripts/verify_workflow.py` plus the project tests
- **`@Fix [bug]`**: find and fix the root cause, with a test

## 4. Reference files (open on demand)
`docs/WORKFLOW_PLAN.md`, `docs/SKILL_COVERAGE.md`, `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/USER_GUIDE.md`,
`docs/CAPABILITIES.md`, `docs/STATE.md`, `docs/SESSION_HANDOFF.md`.
