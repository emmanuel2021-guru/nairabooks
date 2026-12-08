---
name: stitch-frontend-builder
description: >-
  Use this skill whenever the user asks to build, design, or generate the frontend using Google Stitch, StitchMCP tools, and Vibecode Kit skills (@BuildFrontendWithStitch, "build frontend with stitch", "generate UI in stitch", or "turn stitch design into React components").
---
# Google Stitch Frontend Builder (`stitch-frontend-builder`)

Orchestrate **Google Stitch** (`StitchMCP`), specialized design skills (`ui-ux-designer`, `tailwind-design-system`), and engineering skills (`frontend-developer`, `react-state-management`, `ui-visual-validator`) in a **Design-First** workflow. 

Every frontend built with this skill includes **mandatory animations and micro-interactions by default** to feel alive and polished.

## When to Use This Skill
- Immediately after Phase 0 (Idea) and Phase 3 (PRD) to plan and preview the UI/UX before backend code.
- The user invokes `@BuildFrontendWithStitch [project-name]` or `@PlanFrontendUI`.
- You need to plan every screen, generate multiple-choice UI questions, run StitchMCP for all screens, and provide a local interactive flow preview.

---

## Instructions

### Step 0: Present the Interactive UI/UX Questionnaire
Before generating any screen, the AI MUST present the user with a multiple-choice questionnaire (using `ask_question` or formatted choices in chat) to lock in design preferences:

1. **Visual Style & Personality:**
   - `(Recommended) Modern Clean SaaS` (Crisp slate borders, high contrast, subtle elevation)
   - `Minimalist Neo-Brutalist` (Bold borders, high typography contrast, raw structured cards)
   - `Warm Editorial / Glassmorphic` (Soft gradients, frosted glass panels, inviting curves)
   - `High-Density Dark Cockpit` (Graphite canvas, glowing data indicators, tabular layout)

2. **Mandatory Motion & Animations (Every app must feel alive):**
   - `(Recommended) Smooth Spring & Micro-Interactions (Framer Motion)` (Spring physics for modals, button scale-tap 0.97, staggered list fades, skeleton shimmer)
   - `Playful & Fluid Motion` (Elastic bounce-ins, animated progress counters, slide-overs)
   - `Subtle & Snappy (Tailwind Animate)` (Fast 150ms transitions, smooth hover lifts)

3. **Iconography System:**
   - `(Recommended) Lucide React` (Featherweight, 24px strokes, pixel-consistent)
   - `Phosphor Icons` (Regular, duotone, bold, and fill variants)
   - `Heroicons` (Clean, micro-solid and outline variants)

4. **Typography Hierarchy:**
   - `(Recommended) Plus Jakarta Sans + Inter` (Punchy headlines + neutral readable body)
   - `Geist Sans + Geist Mono` (Ultra-modern developer aesthetic)
   - `Outfit + DM Sans` (Friendly geometric curves)

5. **Theme & Appearance Mode:**
   - `(Recommended) Smooth Dynamic Light/Dark Toggle` (System-detect + animated toggle switch)
   - `Dark Mode Exclusive`
   - `Light Mode Exclusive`

---

### Step 1: Generate the Screen Flow Dossier (`docs/UI_FLOW_SPEC.md`)
Run the pipeline with the chosen UI parameters:
```bash
python scripts/stitch_frontend_pipeline.py --project-name "<ProjectName>" \
  --theme-style "<theme>" --animation-style "<anim>" \
  --icon-set "<icons>" --font-family "<font>" --color-mode "<mode>"
```
This generates:
- **`docs/UI_FLOW_SPEC.md`**: Complete user journey graph (Mermaid), screen-by-screen anatomy dossiers (empty states, active states, click triggers), and exact Stitch prompts for ALL screens.
- **`docs/DESIGN.md`**: Theme tokens, palette, and Framer Motion spring physics curves.
- **`stitch/preview/index.html`**: A standalone, local dot-grid interactive canvas prototype where all screens can be previewed side-by-side in your browser.

---

### Step 2: Direct StitchMCP Generation Loop (All Screens)
Using `StitchMCP` directly (no web Rapid needed):
1. **Initialize Project & Design System:**
   ```json
   call_mcp_tool(ServerName="StitchMCP", ToolName="create_project", Arguments={"title": "<ProjectName>"})
   ```
   Encode `docs/DESIGN.md` to base64, then:
   ```json
   call_mcp_tool(ServerName="StitchMCP", ToolName="upload_design_md", Arguments={"projectId": "<projectId>", "designMdBase64": "<base64>"})
   ```
2. **Generate Every Screen Sequentially:**
   For **each** screen in `docs/UI_FLOW_SPEC.md` (no 3-screen limit!):
   ```json
   call_mcp_tool(ServerName="StitchMCP", ToolName="generate_screen_from_text", Arguments={
       "projectId": "<projectId>",
       "prompt": "<stitchPromptFromDossier>",
       "deviceType": "DESKTOP",
       "modelId": "GEMINI_3_8_FLASH"
   })
   ```
3. **Download HTML Assets:**
   For each screen, call `StitchMCP.download_file` with the resource name from `html_code.name` and save to `stitch/screens/<screen_slug>.html`.

---

### Step 3: Decompose into Animated React / Tailwind Components
Lock the frontend skills using Method 1:
```text
@LoadPreset web-nextjs
```
Using `frontend-developer` and `tailwind-design-system`:
1. Parse the downloaded Stitch HTML.
2. Slice into modular components in `src/components/`.
3. Wrap components with **Framer Motion** spring animations matching `docs/DESIGN.md`:
   - `whileHover={{ y: -2 }}`, `whileTap={{ scale: 0.97 }}`
   - `initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}`
4. Wire client state using `react-state-management` (TanStack Query + React Hook Form + Zod).
5. Audit WCAG AA contrast and keyboard accessibility with `ui-visual-validator`.
