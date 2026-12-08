# ⚡ Antigravity Dynamic Vibecode Kit

Build real, production-grade products in **Google Antigravity**—designed equally for **non-developers** (plain-English prompts, guided questions, zero terminal required after setup) and **developers** (CLI compilation, `100%` skill audits, ADRs, TDD loops, and automated verification).

Unlike static kits that hardcode one fixed stack, this kit connects directly to the **307-Skill Decision Wizard**, compiles the optimal workflow from **only the skills you chose**, guarantees **100% of those skills are actually executed and verified**, and enforces **context management + living documentation at every stage**.

---

## How It Works in 3 Simple Steps

### Step 1: Answer the Simple Questions in the Wizard
Open `wizard/skills_decision_wizard.html` in your browser (or pick one of the 3 built-in Quick Examples).
- Answer the 18 jargon-free questions (e.g., *Does your app save data?*, *Do users log in or pay?*, *Easy hosting or enterprise AWS?*).
- Click **"Download `wizard-selection.json`"** *(recommended for CLI)* **OR** click **"Copy Chat Prompt (No Terminal Needed)"**.

### Step 2: Generate Your Dynamic Project Workflow
Pick whichever path matches how you like to work:

- **Option A — 1 Command (Developers / PowerShell / Terminal):**
  ```powershell
  .\scripts\init-project.ps1 -WizardJson .\wizard-selection.json -TargetDir ..\my-real-app
  ```
  *(Copies **only** your chosen skills from the bundled `skills/` library of `307` skills directly into `<target>/.agents/skills/` for a portable repo. Pass `-Mode link` if you prefer `.agents/skills.json` linking back to `skills/` instead.)*

- **Option B — Zero-Terminal Chat Setup (Non-Developers):**
  Bootstrap any empty folder once with `.\scripts\init-project.ps1 -TargetDir ..\my-real-app` (without `-WizardJson`), open that folder in Google Antigravity, and **paste the "Copy Chat Prompt" output** from the wizard directly into chat.

This generates a self-contained workspace wired with:
- `.agents/skills/` populated cleanly with **100% of your chosen wizard skills** + the 4 kit orchestrator skills (keeping unrelated skills out of context!)
- `.agents/rules/` enforcing the **Live HUD**, **Plain-English Prompt Enhancer**, **100% Skill Coverage Gate**, and **5-File Stage Documentation + Context Handoff Gate**
- `AGENTS.md` (strictly `< 24 KB` per Antigravity rule limits)
- `docs/WORKFLOW_PLAN.md` (your optimal dynamic Phase 0 -> Phase 12 Mermaid & execution plan)
- `docs/SKILL_COVERAGE.md` (100% skill execution tracker: every single chosen skill mapped with proof)
- Living docs initialized cleanly: `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/STAGE_LOG.md`, `docs/STATE.md`, `docs/SESSION_HANDOFF.md`, `docs/USER_GUIDE.md`
- `scripts/verify_workflow.py` (objective check confirming `0` dropped skills and valid docs)

### Step 3: Build Your App Stage-by-Stage
1. Open your newly created project folder in **Google Antigravity**.
2. Describe your product idea in plain English (for example: *"I want a web app that splits restaurant bills from a photo of the receipt"*).
3. Antigravity reads `docs/STATE.md`, runs **one Phase or Vertical Slice at a time**, updates all living documentation at the end of each stage, checks off executed skills in `docs/SKILL_COVERAGE.md`, and stops with a simple `[1 | 2 | 3 | 4]` menu.
4. Reply **`1`** to advance, **`2`** (`@SaveContext`) whenever you want a clean fresh-chat handoff, or explain changes in everyday English!

---

## Updating Your Workflow Mid-Project
Changed your mind later (for example, deciding to add Stripe billing or Kubernetes)?
Re-run the wizard, download the new `wizard-selection.json`, and run with `-PreserveDocs` so your existing `PRD.md`, `STAGE_LOG.md`, and `[x]` checkmarks stay intact:
```powershell
.\scripts\init-project.ps1 -WizardJson .\wizard-selection.json -TargetDir ..\my-real-app -PreserveDocs
```

---

## 🔒 Loading & Unloading Specific Skills On The Fly (Method 1)

Want the AI to strictly use a specific set of skills for a task and ignore everything else, then unload them when done?

### In Chat (Non-Developers & Developers)
- **Lock skills:** Type `@LoadSkills python-pro, tdd-orchestrator` (or `@LoadPreset backend-tdd`). The AI injects the mandate into `AGENTS.md` and restricts `.agents/skills.json`. From that turn on, the AI **must always use those skills for every task**.
- **Check active skills:** Type `@SkillStatus`.
- **Unload skills:** Type `@UnloadSkills`. The AI reverts to standard stage workflow.

### Via Command Line
```powershell
# Load specific skills
python scripts/manage_skills.py load python-pro tdd-orchestrator

# Or load a 1-command preset (backend-tdd, web-nextjs, security-audit, bug-fix, seo-docs)
python scripts/manage_skills.py load --preset security-audit

# Check status
python scripts/manage_skills.py status

# Unload when finished with the task
python scripts/manage_skills.py unload
```

---

## 🔍 Scanning an Existing Frontend (Reverse-Engineering Backend Specs)

Already have a frontend built (e.g. Next.js, React, Vue, Svelte, or HTML/JS) and need the AI to compute and document every backend functionality down to the minute detail?

### In Chat
Type:
```text
@ScanFrontend frontend/
```
*(Or simply: "Scan my frontend folder and document all backend requirements in depth.")*

### Via Command Line
```powershell
# Standard run (derives schemas exclusively from detected forms/tables)
python scripts/scan_frontend.py --frontend path/to/frontend --output docs/BACKEND_SPEC.md --project-name "MyApp"

# Strict mode: fail fast if 0 routes or forms are found; zero fallback data
python scripts/scan_frontend.py --frontend path/to/frontend --output docs/BACKEND_SPEC.md --strict
```

### What It Generates
The scanner inspects 6 structural frontend layers and produces `docs/BACKEND_SPEC.md`:
1. **Interactive Architecture Topology:** Mermaid diagrams mapping UI $\to$ Gateway $\to$ Domain Services $\to$ DB & Async Workers.
2. **Relational Database Model (DDL SQL):** Exact schemas with `UUID` keys, tenant `organization_id`, money columns typed `NUMERIC(14,2)` (never float), timestamps, foreign keys, and indexes derived from UI forms and data grids.
3. **Exhaustive REST API Contracts:** Method, Path, request payload schemas, response DTOs, and HTTP status codes for every detected button, form, and table fetch.
4. **Domain Invariants & Business Logic:** Math rules (e.g. Double-entry debit/credit balance, period locking, idempotency keys, race-condition transactions).
5. **Async Workers:** Background queue tasks (PDF exports, webhooks, email notifications).
6. **Vertical Slice Implementation Roadmap:** Thin, testable slices (Slice 1 to 5) ready for Conductor or TDD execution.

---

## 🎨 Building the Frontend with Google Stitch & Stitch Skills

Want to build a brand new frontend page-by-page from text prompts using **Google Stitch** (`StitchMCP`) combined with your Vibecode Kit skills (`ui-ux-designer`, `tailwind-design-system`, `frontend-developer`, `react-state-management`, `ui-visual-validator`)?

### In Chat
Type:
```text
@BuildFrontendWithStitch MyAccountingApp
```
*(Or simply: "Build the frontend page-by-page with Google Stitch and our skills.")*

### Via Command Line
```powershell
# Standard run
python scripts/stitch_frontend_pipeline.py --project-name "MyApp" --output-spec docs/FRONTEND_STITCH_SPEC.md --output-design docs/DESIGN.md

# Strict mode: require explicit routes or spec file; zero fallback pages
python scripts/stitch_frontend_pipeline.py --project-name "MyApp" --pages "/feed,/profile,/checkout" --strict
```

### The 5-Stage Page-by-Page Cycle
1. **Design System Tokens (`docs/DESIGN.md`):** Configures primary color `#4f46e5`, typography (`Inter`/`Plus Jakarta Sans`), roundness, and elevation for `upload_design_md` / `create_design_system`.
2. **Page Generation in Stitch (`StitchMCP`):** Generates dense, responsive desktop/mobile screens using `generate_screen_from_text` (Gemini 3.8 Flash).
3. **HTML Code Download (`StitchMCP`):** Downloads raw HTML and screenshot assets via `download_file`.
4. **Modular React / Tailwind Slicing (`frontend-developer`):** Slices HTML into clean, reusable TypeScript components in `src/components/` and page routes in `src/pages/`.
5. **State, API & Accessibility Wiring (`react-state-management` + `ui-visual-validator`):** Connects React Hook Form, Zod schemas, and TanStack Query to `docs/BACKEND_SPEC.md`, then audits WCAG AA contrast and keyboard accessibility.
