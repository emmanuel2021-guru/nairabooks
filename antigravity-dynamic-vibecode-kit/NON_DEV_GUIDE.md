# Non-Developer Guide: How to Build Your App with Zero Coding Jargon

You do **not** need to know programming terms, terminal commands, or complex prompt engineering to use this kit. Everything happens through simple multiple-choice questions and short replies in plain English.

---

## 1. Pick What Your App Needs (2 Minutes)
1. Double-click `wizard/skills_decision_wizard.html` to open it in Chrome/Edge.
2. Answer each question in plain English (hover/read the short line under each button—there are no trick questions!).
   - *Tip:* Try clicking one of the **Quick examples** at the top first (`Bill-Splitter Web App`, `Paid SaaS App`, or `Quick Python Script`) to see how it works.
3. Click the green/primary **"Copy Chat Prompt (No Terminal Needed)"** button on the right (or **"Download `wizard-selection.json`"**).

---

## 2. Build Step-by-Step Without Getting Overwhelmed
Once your project folder is open in **Google Antigravity**:
1. **Paste what you copied** from the wizard (if your folder isn't set up yet) -> Antigravity sets up your custom workflow automatically and shows you how many skills it loaded.
2. **Describe your idea naturally**, like you're telling a friend:
   > *"Build an app where friends upload a dinner receipt photo, tap what they ate, and see who owes what with one shareable link."*
3. Notice how **every message from Antigravity** starts with a compact 4-line box showing:
   - What stage it's currently working on
   - How many of your wizard skills have been used (`X / N`)
   - Which documentation files were updated
   - How healthy the chat memory is (`Turn X/10`)
4. At the end of each step, Antigravity **stops and asks what you want to do next**:
   - Type **`1`** -> move to the next step automatically.
   - Type **`2`** -> save everything safely to `docs/SESSION_HANDOFF.md` so you can open a clean **New Chat** without the AI forgetting anything.
   - Type **`3`** -> see plain-English progress notes and remaining skills.
   - Or just **type what you want changed** in everyday words (*"make the buttons bigger"*, *"add dark mode"*, *"this page crashes when I upload a PNG"*).

---

## 3. Where Your Project Memory & Docs Live
If you ever wonder what the AI built or why, open any of these plain-English files inside `docs/`:
- **`docs/PRD.md`** — What your app does and the checklist of requested features.
- **`docs/USER_GUIDE.md`** — How someone uses your finished app, written cleanly.
- **`docs/STAGE_LOG.md`** — A diary of everything built and tested in every stage.
- **`docs/SESSION_HANDOFF.md`** — Copy-paste prompt to resume smoothly in a brand-new chat anytime.
- **`docs/SKILL_COVERAGE.md`** — Proof that 100% of the skills selected in the wizard were actually applied.

---

## 4. How to Lock the AI to Specific Skills (and Unload When Done)
Want the AI to act like a specific specialist for a while (like writing strict tests, doing security, or fixing bugs)?

- **Lock skills for your next tasks:**
  Type in chat: `@LoadSkills python-pro, tdd-orchestrator`
  *(Or use a shortcut preset like `@LoadPreset security-audit` or `@LoadPreset bug-fix`)*
  The AI will immediately confirm and will **strictly follow those skills for every task you give it**.
- **Check what's currently locked:**
  Type: `@SkillStatus`
- **Unload when you're done:**
  Type: `@UnloadSkills`
  The AI immediately releases the lock and goes back to normal!

---

## 5. Have an Existing Frontend Already? (Instant Backend Blueprint)
If you already have frontend screens or pages built, the AI can scan them and tell you **exactly what backend needs to be built down to the minute detail**:

- Simply type in chat:
  > *"@ScanFrontend frontend"*
  *(or just: "Scan my frontend folder and write down the backend requirements")*

- The AI will inspect every button, form input, table column, and link, then write an exhaustive blueprint in `docs/BACKEND_SPEC.md` showing:
  1. The exact database tables and columns needed (with proper data types and security).
  2. Every API endpoint required.
  3. The business calculations and state rules for your specific app.
  4. A simple step-by-step checklist to build each part.

> **Tip:** Want zero guessing? Tell the AI: *"Scan in strict mode with zero fallbacks"*—if a folder is empty or files are missing, it will tell you immediately instead of guessing.

---

## 6. Need to Create Screens from Scratch? (Google Stitch AI Design)
Don't have a frontend yet and want beautiful, production-grade screens generated automatically?

- Simply type in chat:
  > *"@BuildFrontendWithStitch MyApp"*
  *(or just: "Design and build my frontend screens using Google Stitch")*

- The AI will:
  1. Set up a unified visual theme in Google Stitch (`docs/DESIGN.md`) with matching fonts and colors.
  2. Generate each page screen-by-screen using Google Stitch's AI design engine.
  3. Download the code and slice it into clean React components with responsive Tailwind CSS.
  4. Connect the forms, tables, and buttons to your backend APIs and verify accessibility!
