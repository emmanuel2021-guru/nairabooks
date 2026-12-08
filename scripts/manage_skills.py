#!/usr/bin/env python3
"""Manage active mandatory skills in an Antigravity Vibecode workspace.

Dynamically load, enforce, inspect, and unload specific skills in AGENTS.md and .agents/skills.json.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

START_MARKER = "<!-- ACTIVE_MANDATORY_SKILLS_START -->"
END_MARKER = "<!-- ACTIVE_MANDATORY_SKILLS_END -->"
MAX_AGENTS_BYTES = 24000

COMMON_PRESETS: dict[str, dict[str, Any]] = {
    "backend-tdd": {
        "description": "Strict test-driven backend development (Red-Green-Refactor)",
        "skills": [
            "tdd-orchestrator",
            "tdd-workflows-tdd-cycle",
            "tdd-workflows-tdd-red",
            "tdd-workflows-tdd-green",
            "tdd-workflows-tdd-refactor",
            "backend-development-feature-development",
        ],
    },
    "python-tdd": {
        "description": "Python feature development with pytest and strict TDD",
        "skills": [
            "python-pro",
            "python-testing-patterns",
            "tdd-orchestrator",
            "async-python-patterns",
        ],
    },
    "web-nextjs": {
        "description": "Modern Next.js, React, Tailwind, and TypeScript UI/frontend",
        "skills": [
            "typescript-pro",
            "nextjs-app-router-patterns",
            "tailwind-design-system",
            "frontend-developer",
            "ui-ux-designer",
        ],
    },
    "security-audit": {
        "description": "Comprehensive security, vulnerability scanning, and code audit",
        "skills": [
            "security-auditor",
            "backend-security-coder",
            "frontend-security-coder",
            "sast-configuration",
            "dependency-management-deps-audit",
        ],
    },
    "bug-fix": {
        "description": "Root cause isolation, debugging strategies, and regression testing",
        "skills": [
            "debugger",
            "debugging-strategies",
            "error-detective",
            "unit-testing-test-generate",
        ],
    },
    "seo-docs": {
        "description": "Documentation, developer tutorials, and SEO growth",
        "skills": [
            "docs-architect",
            "code-documentation-doc-generate",
            "tutorial-engineer",
            "seo-content-planner",
            "seo-meta-optimizer",
        ],
    },
}


def find_project_root(start_dir: Path | None = None) -> Path:
    """Find the root directory containing AGENTS.md or .agents."""
    curr = (start_dir or Path.cwd()).resolve()
    for parent in [curr, *curr.parents]:
        if (parent / "AGENTS.md").is_file() or (parent / ".agents").is_dir():
            return parent
    return curr


def load_catalog_skill_descriptions(project_root: Path) -> dict[str, str]:
    """Look up skill descriptions from workflow_catalog.json or local skills."""
    desc_map: dict[str, str] = {}
    catalog_file = project_root / ".agents" / "kit" / "catalog" / "workflow_catalog.json"
    if not catalog_file.is_file():
        kit_dir = project_root / "catalog" / "workflow_catalog.json"
        if kit_dir.is_file():
            catalog_file = kit_dir

    if catalog_file.is_file():
        try:
            data = json.loads(catalog_file.read_text(encoding="utf-8-sig"))
            for blk in data.get("blocks", {}).values():
                lbl = blk.get("label", "Specialist skill")
                for sk in blk.get("skills", []):
                    desc_map[sk] = lbl
        except Exception:
            pass

    skills_dir = project_root / ".agents" / "skills"
    if skills_dir.is_dir():
        for sk_dir in skills_dir.iterdir():
            if sk_dir.is_dir() and sk_dir.name not in desc_map:
                sk_file = sk_dir / "SKILL.md"
                if sk_file.is_file():
                    try:
                        content = sk_file.read_text(encoding="utf-8-sig", errors="ignore")
                        m = re.search(r"description:\s*>?-?\s*(.*?)(?=\n---|\n[a-z_]+:)", content, re.S)
                        if m:
                            desc_map[sk_dir.name] = " ".join(m.group(1).split())[:120]
                    except Exception:
                        pass
    return desc_map


def get_active_mandatory_skills(agents_content: str) -> list[str]:
    """Parse currently active mandatory skills from AGENTS.md."""
    pattern = rf"{re.escape(START_MARKER)}(.*?){re.escape(END_MARKER)}"
    match = re.search(pattern, agents_content, re.S)
    if not match:
        return []
    block = match.group(1)
    return re.findall(r"`([a-zA-Z0-9_-]+)`", block)


def render_mandatory_block(skills: list[str], desc_map: dict[str, str]) -> str:
    """Render the AGENTS.md markdown block for active mandatory skills."""
    if not skills:
        return (
            f"{START_MARKER}\n"
            "## 🔒 Active Mandatory Skills\n"
            "*No specific mandatory skills are currently locked. The AI follows standard stage-by-stage workflow.*\n"
            f"{END_MARKER}"
        )

    lines = [
        START_MARKER,
        "## 🔒 Active Mandatory Skills (MANDATORY FOR ALL TASKS)",
        "> **STRICT MANDATE:** The following skills are locked by the user. For EVERY task, turn, or prompt, you MUST explicitly cite, invoke, and follow each active skill below before and while modifying code:\n",
    ]
    for idx, sk in enumerate(skills, start=1):
        desc = desc_map.get(sk, "Specialist workflow execution")
        lines.append(f"{idx}. `{sk}`: {desc}")

    lines.append(
        "\n*Do NOT complete any request without adhering to the active skills above until the user unloads them.*"
    )
    lines.append(END_MARKER)
    return "\n".join(lines)


def update_agents_md(project_root: Path, skills: list[str], desc_map: dict[str, str]) -> None:
    """Update AGENTS.md with the mandatory skills block."""
    agents_file = project_root / "AGENTS.md"
    if not agents_file.is_file():
        raise FileNotFoundError(f"AGENTS.md not found at {agents_file}")

    content = agents_file.read_text(encoding="utf-8")
    block_text = render_mandatory_block(skills, desc_map)

    pattern = rf"{re.escape(START_MARKER)}.*?{re.escape(END_MARKER)}"
    if re.search(pattern, content, re.S):
        new_content = re.sub(pattern, block_text, content, flags=re.S)
    else:
        # Insert after Section 1 (Always-On Workflow Pillars)
        insert_marker = "## 2. Easy Plain-English Commands"
        if insert_marker in content:
            new_content = content.replace(
                insert_marker,
                f"{block_text}\n\n---\n\n{insert_marker}",
                1,
            )
        else:
            new_content = f"{content.rstrip()}\n\n---\n\n{block_text}\n"

    byte_len = len(new_content.encode("utf-8"))
    if byte_len > MAX_AGENTS_BYTES:
        raise ValueError(
            f"Updated AGENTS.md would be {byte_len} bytes, exceeding Antigravity's {MAX_AGENTS_BYTES}-byte limit!"
        )

    agents_file.write_text(new_content, encoding="utf-8")


def update_skills_json(project_root: Path, active_skills: list[str]) -> None:
    """Update .agents/skills.json include_only filter if present."""
    skills_json_file = project_root / ".agents" / "skills.json"
    if not skills_json_file.is_file():
        return

    try:
        data = json.loads(skills_json_file.read_text(encoding="utf-8-sig"))
        entries = data.get("entries", [])
        if entries and isinstance(entries, list):
            if active_skills:
                # Merge existing wizard skills with active mandatory skills or set to active
                entries[0]["include_only"] = active_skills
            else:
                # Restore to wizard-selection.json if available
                wiz_file = project_root / "wizard-selection.json"
                if wiz_file.is_file():
                    try:
                        wiz_data = json.loads(wiz_file.read_text(encoding="utf-8-sig"))
                        entries[0]["include_only"] = wiz_data.get("selectedSkills", [])
                    except Exception:
                        pass
            skills_json_file.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    except Exception as err:
        sys.stderr.write(f"Warning: could not update .agents/skills.json: {err}\n")


def update_state_md(project_root: Path, active_skills: list[str]) -> None:
    """Record currently locked skills in docs/STATE.md if present."""
    state_file = project_root / "docs" / "STATE.md"
    if not state_file.is_file():
        return

    try:
        content = state_file.read_text(encoding="utf-8")
        status_line = (
            f"- **Active Mandatory Skills:** {', '.join(f'`{s}`' for s in active_skills)}"
            if active_skills
            else "- **Active Mandatory Skills:** `None (Standard Stage Mode)`"
        )
        if "- **Active Mandatory Skills:**" in content:
            new_content = re.sub(r"- \*\*Active Mandatory Skills:\*\*.*", status_line, content)
        else:
            # Add under Current Position
            pos_marker = "## Current Position"
            if pos_marker in content:
                new_content = content.replace(pos_marker, f"{pos_marker}\n{status_line}", 1)
            else:
                new_content = f"{status_line}\n\n{content}"
        state_file.write_text(new_content, encoding="utf-8")
    except Exception:
        pass


def cmd_load(project_root: Path, skills: list[str], reason: str | None = None) -> int:
    """Load and lock specific skills for all subsequent tasks."""
    if not skills:
        print("Error: No skills specified to load. Provide at least one skill name or preset.")
        return 1

    desc_map = load_catalog_skill_descriptions(project_root)
    dedup_skills: list[str] = []
    seen: set[str] = set()
    for s in skills:
        s_clean = s.strip().lstrip("`").rstrip("`")
        if s_clean and s_clean not in seen:
            seen.add(s_clean)
            dedup_skills.append(s_clean)

    update_agents_md(project_root, dedup_skills, desc_map)
    update_skills_json(project_root, dedup_skills)
    update_state_md(project_root, dedup_skills)

    print(f"[LOCKED] Successfully locked {len(dedup_skills)} mandatory skill(s) into AGENTS.md:")
    for idx, sk in enumerate(dedup_skills, start=1):
        print(f"  {idx}. {sk} ({desc_map.get(sk, 'Active')})")
    if reason:
        print(f"  Reason: {reason}")
    print("\nThe AI will now strictly follow these skills for EVERY task you give it.")
    print("To unload them when finished, run: python scripts/manage_skills.py unload")
    return 0


def cmd_unload(project_root: Path) -> int:
    """Unload all locked mandatory skills and revert to standard stage workflow."""
    desc_map = load_catalog_skill_descriptions(project_root)
    update_agents_md(project_root, [], desc_map)
    update_skills_json(project_root, [])
    update_state_md(project_root, [])

    print("[UNLOADED] Successfully unloaded all mandatory skills from AGENTS.md.")
    print("The AI has reverted to standard stage-by-stage workflow.")
    return 0


def cmd_status(project_root: Path) -> int:
    """Display currently locked mandatory skills and status."""
    agents_file = project_root / "AGENTS.md"
    if not agents_file.is_file():
        print(f"Error: AGENTS.md not found at {agents_file}")
        return 1

    content = agents_file.read_text(encoding="utf-8")
    active = get_active_mandatory_skills(content)
    desc_map = load_catalog_skill_descriptions(project_root)

    print(f"Workspace: {project_root}")
    if active:
        print(f"[LOCKED] Active Mandatory Skills ({len(active)} locked):")
        for idx, sk in enumerate(active, start=1):
            print(f"  {idx}. {sk} - {desc_map.get(sk, 'Specialist skill')}")
        print("\nStatus: ENFORCED FOR ALL TASKS. The AI will strictly follow these skills.")
    else:
        print("[UNLOADED] Active Mandatory Skills: None (Standard stage-by-stage mode).")

    skills_json = project_root / ".agents" / "skills.json"
    if skills_json.is_file():
        try:
            data = json.loads(skills_json.read_text(encoding="utf-8-sig"))
            includes = data.get("entries", [{}])[0].get("include_only", [])
            print(f"Mounted in .agents/skills.json: {len(includes)} skills")
        except Exception:
            pass
    return 0


def cmd_presets() -> int:
    """List built-in 1-command skill presets."""
    print("Available 1-Command Skill Presets:\n")
    for name, p in COMMON_PRESETS.items():
        print(f"  • {name}: {p['description']}")
        print(f"    Skills: {', '.join(f'`{s}`' for s in p['skills'])}\n")
    print("To load a preset, run:")
    print("  python scripts/manage_skills.py load --preset <preset-name>")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Manage active mandatory skills in an Antigravity Vibecode workspace."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # Load command
    load_parser = subparsers.add_parser("load", help="Load and lock specific skills into AGENTS.md")
    load_parser.add_argument("skills", nargs="*", help="Skill names to load")
    load_parser.add_argument("--preset", choices=list(COMMON_PRESETS.keys()), help="Load a pre-configured skill pack")
    load_parser.add_argument("--reason", default=None, help="Optional reason for audit log")
    load_parser.add_argument("--project", default=None, help="Project root directory")

    # Unload command
    unload_parser = subparsers.add_parser("unload", help="Unload all mandatory skills from AGENTS.md")
    unload_parser.add_argument("--project", default=None, help="Project root directory")

    # Status command
    status_parser = subparsers.add_parser("status", help="Show currently locked mandatory skills")
    status_parser.add_argument("--project", default=None, help="Project root directory")

    # Presets command
    subparsers.add_parser("presets", help="List built-in common skill presets")

    args = parser.parse_args(argv)
    project_root = find_project_root(Path(args.project) if getattr(args, "project", None) else None)

    if args.command == "load":
        skills_to_load = list(args.skills)
        if args.preset:
            skills_to_load.extend(COMMON_PRESETS[args.preset]["skills"])
        return cmd_load(project_root, skills_to_load, args.reason)
    elif args.command == "unload":
        return cmd_unload(project_root)
    elif args.command == "status":
        return cmd_status(project_root)
    elif args.command == "presets":
        return cmd_presets()
    return 0


if __name__ == "__main__":
    sys.exit(main())
