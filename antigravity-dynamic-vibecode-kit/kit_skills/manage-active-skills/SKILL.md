---
name: manage-active-skills
description: >-
  Use this skill whenever the user asks to load, lock, switch, or unload specific skills (e.g. @LoadSkills, @LoadPreset, @UnloadSkills, @SkillStatus, or "always use these skills for my tasks"), ensuring the AI strictly adheres to the locked skills for every task.
---
# Manage Active Mandatory Skills (`manage-active-skills`)

Dynamically load a specific set of skills that the AI **must always use for every task**, and unload or swap them when moving to a new task.

## When to Use This Skill
- The user asks to "load skills X, Y, Z" or says "always use skill X for my tasks".
- The user uses `@LoadSkills [skills]`, `@LoadPreset [preset]`, or `@UnloadSkills`.
- The user asks what skills are currently active (`@SkillStatus` or `@ActiveSkills`).
- Switching focus between tasks (e.g., from building features to security audit, or from UI design to bug fixing).

---

## Instructions

### 1. Loading Skills (`@LoadSkills <skills>` or `@LoadPreset <preset>`)
When the user wants to lock specific skills for all subsequent tasks:
1. Identify the requested skill names (or preset name, e.g., `backend-tdd`, `python-tdd`, `web-nextjs`, `security-audit`, `bug-fix`, `seo-docs`).
2. Run the skill manager script:
   ```bash
   python scripts/manage_skills.py load <skill-1> <skill-2> ...
   ```
   Or with a preset:
   ```bash
   python scripts/manage_skills.py load --preset <preset-name>
   ```
3. This automatically updates:
   - **`AGENTS.md`**: Injects the `<!-- ACTIVE_MANDATORY_SKILLS_START -->` block instructing the AI to strictly apply these skills to EVERY task.
   - **`.agents/skills.json`**: Restricts `include_only` to the active skills so the context window stays clean.
   - **`docs/STATE.md`**: Records the active mandatory skills.
4. Confirm to the user in plain English:
   - Which skills are now locked.
   - What they enforce.
   - That they can type `@UnloadSkills` whenever they are ready to switch tasks.

### 2. While Skills Are Locked (Enforcement Invariant)
While skills are listed under `<!-- ACTIVE_MANDATORY_SKILLS_START -->` in `AGENTS.md`:
- Begin every task response showing the locked skills in the **Live HUD**:
  `├─ 🔒 MANDATORY SKILLS: [skill-1, skill-2 (LOCKED)]`
- **Strictly apply each locked skill's rules and patterns** (e.g., if `tdd-orchestrator` is locked, you MUST write the failing test before modifying any production code).

### 3. Unloading Skills (`@UnloadSkills`)
When the user finishes the task and wants to release the locked skills:
1. Run:
   ```bash
   python scripts/manage_skills.py unload
   ```
2. This resets `AGENTS.md` to standard stage-by-stage mode and restores `.agents/skills.json`.
3. Report back: *"All mandatory skills unloaded. Reverted to standard workflow."*

### 4. Checking Status (`@SkillStatus`)
Run:
```bash
python scripts/manage_skills.py status
```
Show the user which skills are currently locked.
