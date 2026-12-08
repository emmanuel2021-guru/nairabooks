#!/usr/bin/env python3
"""Google Stitch Frontend Pipeline for Antigravity Dynamic Vibecode Kit.

Orchestrates the Design-First UI/UX planning and generation pipeline:
1. Generates `docs/UI_FLOW_SPEC.md` (Screen flow graph, screen-by-screen dossiers, animation specs, Stitch prompts).
2. Generates `docs/DESIGN.md` (Theme tokens, typography, iconography, and Framer Motion spring curves).
3. Generates `docs/FRONTEND_STITCH_SPEC.md` (Component slicing manifests, state hooks, and API contracts).
4. Generates a local interactive preview canvas (`stitch/preview/index.html`) on a dot-grid canvas.
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
from pathlib import Path
from typing import Any

UI_THEME_PRESETS = {
    "modern-clean": {
        "name": "Modern Clean SaaS",
        "description": "Crisp slate borders, high contrast, subtle elevation, and authoritative typography.",
        "primaryColor": "#4f46e5",
        "accentColor": "#06b6d4",
        "bgColor": "#f8fafc",
        "surfaceColor": "#ffffff",
        "textColor": "#0f172a",
        "roundness": "ROUND_EIGHT",
    },
    "neo-brutalist": {
        "name": "Minimalist Neo-Brutalist",
        "description": "Bold borders, high typography contrast, raw structured cards, and punchy accents.",
        "primaryColor": "#18181b",
        "accentColor": "#f59e0b",
        "bgColor": "#f4f4f5",
        "surfaceColor": "#ffffff",
        "textColor": "#09090b",
        "roundness": "ROUND_FOUR",
    },
    "warm-editorial": {
        "name": "Warm Editorial & Glassmorphic",
        "description": "Soft gradients, frosted glass panels, inviting curves, and warm earth/stone tones.",
        "primaryColor": "#0d9488",
        "accentColor": "#f97316",
        "bgColor": "#fafaf9",
        "surfaceColor": "#ffffff",
        "textColor": "#1c1917",
        "roundness": "ROUND_TWELVE",
    },
    "dark-cockpit": {
        "name": "High-Density Dark Cockpit",
        "description": "Graphite/zinc canvas, glowing data indicators, and compact tabular layouts.",
        "primaryColor": "#3b82f6",
        "accentColor": "#10b981",
        "bgColor": "#090d16",
        "surfaceColor": "#111827",
        "textColor": "#f9fafb",
        "roundness": "ROUND_EIGHT",
    },
}

ANIMATION_PROFILES = {
    "smooth-spring": {
        "name": "Smooth Spring & Micro-Interactions (Framer Motion)",
        "description": "Spring physics for modal sheets, staggered list fades, tap scale feedback, and shimmer skeletons.",
        "springConfig": "stiffness: 320, damping: 26, mass: 0.8",
        "tapScale": "whileTap={{ scale: 0.97 }}",
        "hoverLift": "whileHover={{ y: -2 }}",
        "transitionDuration": "0.22s",
    },
    "playful-fluid": {
        "name": "Playful & Fluid Motion",
        "description": "Elastic bounce entries, fluid morphing icons, progress counter fills, and slide-overs.",
        "springConfig": "stiffness: 400, damping: 18, mass: 1.0",
        "tapScale": "whileTap={{ scale: 0.95 }}",
        "hoverLift": "whileHover={{ y: -4, scale: 1.02 }}",
        "transitionDuration": "0.35s",
    },
    "subtle-snappy": {
        "name": "Subtle & Snappy (Tailwind Animate)",
        "description": "Fast 150ms transitions, clean tab cross-fades, and lightweight hover states.",
        "springConfig": "stiffness: 500, damping: 35, mass: 0.5",
        "tapScale": "active:scale-[0.98]",
        "hoverLift": "hover:-translate-y-0.5",
        "transitionDuration": "0.15s",
    },
}

ICON_SETS = {
    "lucide-react": "Lucide React (Featherweight, 24px strokes, pixel-consistent across modern Next.js/Tailwind apps)",
    "phosphor-icons": "Phosphor Icons (Versatile weight classes: regular, duotone, bold, and fill)",
    "heroicons": "Heroicons (Designed by Tailwind Labs, crisp micro-solid and outline variants)",
}

FONT_PAIRINGS = {
    "plus-jakarta-sans": {"headline": "Plus Jakarta Sans", "body": "Inter", "mono": "JetBrains Mono"},
    "geist": {"headline": "Geist Sans", "body": "Geist Sans", "mono": "Geist Mono"},
    "outfit": {"headline": "Outfit", "body": "DM Sans", "mono": "Space Mono"},
    "inter": {"headline": "Inter", "body": "Inter", "mono": "Roboto Mono"},
}


def generate_default_pages(project_name: str) -> list[dict[str, Any]]:
    """Generate dynamic, domain-agnostic page specifications tailored to project_name."""
    slug = re.sub(r"[^a-zA-Z0-9_]", "", project_name.lower()) or "app"
    return [
        {
            "route": "/dashboard",
            "title": f"{project_name} Dashboard & Overview",
            "role": "Central cockpit displaying summary metrics, recent activity feed, and primary CTA shortcuts.",
            "components": ["MetricSummaryCards", "RecentActivityFeed", "QuickActionsBar", "DataOverviewChart"],
            "apiEndpoints": [f"GET /api/v1/{slug}/metrics", f"GET /api/v1/{slug}/activity"],
            "stateHooks": ["useMetricsQuery", "useActivityQuery"],
            "emptyState": "Friendly welcome card with an animated 'Getting Started' illustration and a '+ Create First Item' primary button.",
            "populatedState": "4 top metric cards with percentage trend pills, 65% interactive chart view, and 35% live activity stream.",
            "navigationTriggers": "Tapping '+ Create First Item' pushes to `/{slug}/new`; tapping any activity row navigates to `/{slug}/[id]`.",
            "stitchPrompt": (
                f"Modern desktop dashboard for {project_name}. Clean top navigation with workspace switcher, "
                "user profile menu, and global search bar. Top KPI row: 4 key metric stat cards with percentage trend pills. "
                "Main layout: 65% interactive chart view displaying time-series activity, 35% recent activity feed with "
                "status badges and timestamps. Responsive grid, sleek typography, subtle borders, animated micro-interactions, Tailwind CSS."
            ),
        },
        {
            "route": f"/{slug}",
            "title": f"{project_name} Primary Data Explorer",
            "role": "High-density data table and search filter interface for managing primary records.",
            "components": ["DataTableHeader", "RecordTableView", "FilterDrawer", "BatchActionsBar"],
            "apiEndpoints": [f"GET /api/v1/{slug}/items", f"POST /api/v1/{slug}/items"],
            "stateHooks": ["useItemsQuery", "useBatchMutation"],
            "emptyState": "Zero-records placeholder card with search reset button and quick-import helper.",
            "populatedState": "Paginated table view (1-25 of 450 items) with sortable headers, status pills, and row checkbox selection.",
            "navigationTriggers": "Clicking a table row pushes to `/{slug}/[id]`; clicking '+ New' button opens `/{slug}/new`.",
            "stitchPrompt": (
                f"High-density data explorer page for {project_name}. Header with search input, status filter tabs, "
                "and '+ Create New' primary action button. Main content is a data table with sortable columns, status pills, "
                "checkbox row selection, pagination footer, and action menu dots on each row. Clean minimal design, Tailwind CSS."
            ),
        },
        {
            "route": f"/{slug}/new",
            "title": f"Create New {project_name} Record",
            "role": "Focused creation form screen for adding and configuring new records with client validation.",
            "components": ["RecordFormHeader", "DynamicFieldsSection", "MediaUploadZone", "FormActionFooter"],
            "apiEndpoints": [f"POST /api/v1/{slug}/items"],
            "stateHooks": ["useRecordForm", "useCreateItemMutation"],
            "emptyState": "Clean input form with contextual helper tooltips on required fields.",
            "populatedState": "Two-column form with metadata inputs on the left, configuration toggles and media dropzone on the right.",
            "navigationTriggers": "Submitting form pushes to `/{slug}/[id]` with success toast notification; 'Cancel' returns to `/{slug}`.",
            "stitchPrompt": (
                f"Focused creation form screen for {project_name}. Clean two-column layout: left column contains "
                "essential metadata inputs (Title, Category select, Description textarea, Tags), right column contains "
                "configuration toggles, media upload dropzone, and status settings. Bottom sticky bar with 'Save as Draft' "
                "and 'Submit & Publish' primary button with tap scale micro-interaction."
            ),
        },
        {
            "route": f"/{slug}/[id]",
            "title": f"{project_name} Record Details & Lifecycle",
            "role": "Detailed record inspection view showing item status, configuration attributes, and activity history.",
            "components": ["RecordDetailHeader", "AttributeGrid", "ActivityTimeline", "RecordActionDrawer"],
            "apiEndpoints": [f"GET /api/v1/{slug}/items/:id", f"PUT /api/v1/{slug}/items/:id", f"DELETE /api/v1/{slug}/items/:id"],
            "stateHooks": ["useItemDetailQuery", "useUpdateItemMutation"],
            "emptyState": "Not-found error state with 'Back to Explorer' button if invalid ID.",
            "populatedState": "Header with item title, breadcrumbs, status badge, and action group ('Edit', 'Share', 'Archive'). Main content: attribute specification grid and audit history timeline.",
            "navigationTriggers": "Clicking 'Edit' opens side-over drawer; clicking breadcrumb returns to `/{slug}`.",
            "stitchPrompt": (
                f"Detailed record view for {project_name}. Header with item title, breadcrumbs, status badge, "
                "and action group ('Edit', 'Share', 'Archive'). Main content: attribute specification grid, "
                "audit history timeline, and contextual management panels. Modern minimalist styling, smooth transitions."
            ),
        },
        {
            "route": "/settings",
            "title": f"{project_name} Workspace & User Settings",
            "role": "Preferences, notification controls, team permissions, and account management.",
            "components": ["SettingsNavigationTabs", "GeneralSettingsForm", "SecurityPreferences", "IntegrationCards"],
            "apiEndpoints": [f"GET /api/v1/{slug}/settings", f"PUT /api/v1/{slug}/settings"],
            "stateHooks": ["useSettingsQuery", "useUpdateSettingsMutation"],
            "emptyState": "Default configuration state with 'Reset to Defaults' button.",
            "populatedState": "Left sidebar with navigation tabs (General, Team, Security, Billing, Integrations). Main canvas shows form settings with clean animated toggle switches and inputs.",
            "navigationTriggers": "Tapping sidebar tabs smoothly switches active panels without page reload.",
            "stitchPrompt": (
                f"Workspace settings interface for {project_name}. Left sidebar with tabs (General, Team, "
                "Security, Billing, Integrations). Main canvas shows form settings with clean toggle switches, "
                "input fields, and connected service integration cards. Polished modern UI with smooth transitions."
            ),
        },
    ]


def generate_design_md(project_name: str, options: dict[str, Any]) -> str:
    """Generate production DESIGN.md including theme tokens and mandatory animation specifications."""
    theme = UI_THEME_PRESETS.get(options.get("themeStyle", "modern-clean"), UI_THEME_PRESETS["modern-clean"])
    anim = ANIMATION_PROFILES.get(options.get("animationStyle", "smooth-spring"), ANIMATION_PROFILES["smooth-spring"])
    fonts = FONT_PAIRINGS.get(options.get("fontFamily", "plus-jakarta-sans"), FONT_PAIRINGS["plus-jakarta-sans"])
    icon_name = ICON_SETS.get(options.get("iconSet", "lucide-react"), ICON_SETS["lucide-react"])
    color_mode = options.get("colorMode", "dynamic-toggle")

    return f"""# Design System Specification: `{project_name}`

> **Generated by Antigravity Dynamic Vibecode Kit (Design-First Pipeline)**
> Defines visual tokens, iconography, and mandatory animations for Google Stitch & Next.js Tailwind integration.

---

## 1. Visual Theme & Personality
- **Style Preset:** `{theme['name']}` — {theme['description']}
- **Color Mode:** `{color_mode.upper()}` (Supports smooth theme switching with zero layout shift).
- **Iconography Library:** `{icon_name}`.

---

## 2. Color Palette & Semantic Tokens
- **Brand Primary:** `{theme['primaryColor']}` — Primary buttons, active navigation states, focus rings.
- **Accent / Interactive:** `{theme['accentColor']}` — Badges, highlighted indicators, trend lines.
- **Surface / Background:** `{theme['bgColor']}` for main canvas, `{theme['surfaceColor']}` for elevated cards.
- **Text Primary:** `{theme['textColor']}` for high-contrast headlines and tabular data.
- **Text Muted:** `#64748b` (Slate 500) for labels, secondary subtitles, and table headers.
- **Borders & Dividers:** `#e2e8f0` (Slate 200 light) / `#1f2937` (Dark) with 1px precision.

---

## 3. Typography Scale
- **Headline Font:** `{fonts['headline']}` (Tight letter-spacing `-0.02em`, font weights 600 & 700).
- **Body Font:** `{fonts['body']}` (Neutral, readable at small UI scale: 12px - 14px).
- **Monospace Font:** `{fonts['mono']}` (Used for codes, monetary values, timestamps, and UUIDs).

---

## 4. Mandatory Animation & Motion System (`framer-motion`)
Every screen built with this kit MUST include animations to make the application look and feel alive:

- **Physics Profile:** `{anim['name']}`
  - Spring Parameters: `{anim['springConfig']}`
  - Standard Transition Duration: `{anim['transitionDuration']}`
- **Micro-Interactions:**
  - Button Tap Feedback: `{anim['tapScale']}`
  - Card Hover Elevation: `{anim['hoverLift']}` with subtle border color transition.
  - Page Slide Transitions: `initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}`.
  - Staggered Child Lists: `staggerChildren: 0.05` on dynamic list rows.
  - Loading State: Animated pulse shimmer skeletons (`animate-pulse`).

---

## 5. UI Shape & Elevation Tokens
- **Roundness:** `{theme['roundness']}` (`rounded-lg` on cards/inputs, `rounded-md` on buttons/badges).
- **Shadows:** Soft diffuse shadows (`shadow-sm` on flat cards, `shadow-lg` on floating modal drawers).
- **Density:** Compact desktop spacing with 8px grid baseline.
"""


def generate_ui_flow_spec(project_name: str, pages: list[dict[str, Any]], options: dict[str, Any]) -> str:
    """Generate comprehensive pre-Stitch UI/UX planning document with flow graph and screen dossiers."""
    theme = UI_THEME_PRESETS.get(options.get("themeStyle", "modern-clean"), UI_THEME_PRESETS["modern-clean"])
    anim = ANIMATION_PROFILES.get(options.get("animationStyle", "smooth-spring"), ANIMATION_PROFILES["smooth-spring"])
    fonts = FONT_PAIRINGS.get(options.get("fontFamily", "plus-jakarta-sans"), FONT_PAIRINGS["plus-jakarta-sans"])

    lines = [
        f"# Complete UI/UX Screen Flow & Interaction Blueprint: `{project_name}`",
        "",
        "> **Pre-Generation Planning Document for Google Stitch (`StitchMCP`)**",
        "> Maps the entire user journey, visual hierarchy, micro-interactions, state variations, and exact Stitch prompts",
        "> for every single screen before triggering code generation.",
        "",
        "---",
        "",
        "## 1. User Journey & Screen Flow Topology",
        "",
        "```mermaid",
        "flowchart TD",
    ]

    # Build Mermaid flow
    for i in range(len(pages) - 1):
        curr_route = pages[i]["route"]
        next_route = pages[i + 1]["route"]
        curr_id = re.sub(r"[^a-zA-Z0-9]", "_", curr_route).strip("_")
        next_id = re.sub(r"[^a-zA-Z0-9]", "_", next_route).strip("_")
        lines.append(f"    S_{curr_id}[\"{pages[i]['title']}\\n`{curr_route}`\"] -->|Nav / Action| S_{next_id}[\"{pages[i+1]['title']}\\n`{next_route}`\"]")

    lines.extend([
        "```",
        "",
        "---",
        "",
        "## 2. UI/UX Questionnaire & Style Profile",
        f"- **Visual Theme:** `{theme['name']}` ({theme['description']})",
        f"- **Typography Pairing:** `{fonts['headline']}` (Headlines) + `{fonts['body']}` (Body) + `{fonts['mono']}` (Monospace)",
        f"- **Icon Library:** `{ICON_SETS.get(options.get('iconSet', 'lucide-react'))}`",
        f"- **Color Mode:** `{options.get('colorMode', 'dynamic-toggle').upper()}` with animated theme toggle switch",
        f"- **Mandatory Motion System:** `{anim['name']}` ({anim['springConfig']})",
        "",
        "---",
        "",
        "## 3. Screen-by-Screen Anatomy Dossiers (All Screens)",
        "",
    ])

    for idx, page in enumerate(pages, start=1):
        lines.extend([
            f"### 3.{idx} Screen: `{page['route']}` — {page['title']}",
            f"- **Role in User Flow:** {page.get('role', page.get('description', 'User interface.'))}",
            f"- **Components Sliced:** {', '.join(f'`{c}.tsx`' for c in page['components'])}",
            "",
            "#### A. Visual Layout & Wireframe Anatomy",
            f"- **Empty State (First-Time User):** {page.get('emptyState', 'Friendly empty state card with CTA.')}",
            f"- **Populated State (Active Data):** {page.get('populatedState', 'Standard high-density data layout.')}",
            f"- **Navigation Triggers:** {page.get('navigationTriggers', 'Standard route link navigation.')}",
            "",
            "#### B. Mandatory Motion & Micro-Interactions",
            f"- **Page Transition:** `initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}` ({anim['transitionDuration']}).",
            f"- **Card Interaction:** {anim['hoverLift']} with smooth shadow expansion.",
            f"- **Button Action:** {anim['tapScale']} on primary and secondary buttons.",
            "",
            "#### C. Tailored Google Stitch Prompt",
            "```text",
            page["stitchPrompt"],
            "```",
            "",
            "---",
            "",
        ])

    lines.extend([
        "## 4. StitchMCP Direct Generation Execution Protocol",
        "How the AI executes this plan directly via Stitch MCP without web dependencies:",
        "",
        "1. **Initialize Project & Design System:**",
        "   ```json",
        "   call_mcp_tool(ServerName=\"StitchMCP\", ToolName=\"create_project\", Arguments={\"title\": \"" + project_name + "\"})",
        "   call_mcp_tool(ServerName=\"StitchMCP\", ToolName=\"upload_design_md\", Arguments={\"projectId\": \"<id>\", \"designMdBase64\": \"<b64>\"})",
        "   ```",
        "2. **Sequential Multi-Screen Generation Loop (All Screens):**",
        "   The AI iterates over each screen in Section 3 and calls `StitchMCP.generate_screen_from_text` sequentially within the same project ID.",
        "3. **Download Assets & Build Local Preview Canvas:**",
        "   The AI calls `StitchMCP.download_file` for all generated screens and assembles `stitch/preview/index.html` for local visual testing.",
    ])

    return "\n".join(lines) + "\n"


def generate_local_preview_canvas(project_name: str, pages: list[dict[str, Any]], options: dict[str, Any]) -> str:
    """Generate a standalone local HTML preview canvas rendering all screens side-by-side on a dot grid."""
    theme = UI_THEME_PRESETS.get(options.get("themeStyle", "modern-clean"), UI_THEME_PRESETS["modern-clean"])
    cards_html = []

    for idx, p in enumerate(pages, start=1):
        clean_title = html.escape(p["title"])
        clean_route = html.escape(p["route"])
        clean_role = html.escape(p.get("role", p.get("description", "")))
        clean_prompt = html.escape(p["stitchPrompt"][:160] + "...")

        cards_html.append(f"""
        <div class="screen-card" id="card-{idx}">
            <div class="screen-header">
                <span class="badge">Screen {idx}</span>
                <span class="route">{clean_route}</span>
            </div>
            <div class="screen-frame">
                <div class="frame-mock">
                    <div class="mock-nav">
                        <div class="nav-brand">{clean_title}</div>
                        <div class="nav-dots"><span></span><span></span><span></span></div>
                    </div>
                    <div class="mock-body">
                        <div class="mock-kpi-row">
                            <div class="kpi-box"><h3>Metric 1</h3><p>+12.4%</p></div>
                            <div class="kpi-box"><h3>Metric 2</h3><p>Active</p></div>
                        </div>
                        <div class="mock-card">
                            <h4>{clean_title} Content Area</h4>
                            <p class="role-desc">{clean_role}</p>
                            <div class="mock-action-btn">+ Primary Action</div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="screen-footer">
                <p class="prompt-preview"><strong>Stitch Prompt:</strong> {clean_prompt}</p>
            </div>
        </div>
        """)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{html.escape(project_name)} — Stitch Interactive Preview Canvas</title>
    <style>
        :root {{
            --bg-color: #0b0f19;
            --dot-color: rgba(255, 255, 255, 0.08);
            --card-bg: #111827;
            --primary: {theme['primaryColor']};
            --text-main: #f9fafb;
            --text-muted: #9ca3af;
            --border: #1f2937;
        }}
        * {{ box-sizing: border-box; margin: 0; padding: 0; }}
        body {{
            background-color: var(--bg-color);
            background-image: radial-gradient(var(--dot-color) 1px, transparent 1px);
            background-size: 20px 20px;
            color: var(--text-main);
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            min-height: 100vh;
            overflow-x: auto;
        }}
        header {{
            position: sticky; top: 0; z-index: 50;
            background: rgba(11, 15, 25, 0.85);
            backdrop-filter: blur(12px);
            border-bottom: 1px solid var(--border);
            padding: 16px 24px;
            display: flex; justify-content: space-between; align-items: center;
        }}
        .brand {{ display: flex; align-items: center; gap: 12px; }}
        .brand h1 {{ font-size: 18px; font-weight: 700; }}
        .badge-count {{
            background: rgba(79, 70, 229, 0.2);
            color: #818cf8;
            padding: 4px 10px;
            border-radius: 999px;
            font-size: 12px;
            font-weight: 600;
        }}
        .canvas-row {{
            display: flex; gap: 32px; padding: 40px;
            width: max-content;
        }}
        .screen-card {{
            background: var(--card-bg);
            border: 1px solid var(--border);
            border-radius: 16px;
            width: 340px;
            padding: 16px;
            box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
            transition: transform 0.2s ease, border-color 0.2s ease;
        }}
        .screen-card:hover {{
            transform: translateY(-4px);
            border-color: var(--primary);
        }}
        .screen-header {{
            display: flex; justify-content: space-between; align-items: center;
            margin-bottom: 12px;
        }}
        .badge {{ background: var(--border); padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 600; }}
        .route {{ font-family: monospace; font-size: 12px; color: var(--text-muted); }}
        .screen-frame {{
            background: #030712;
            border: 1px solid var(--border);
            border-radius: 12px;
            overflow: hidden;
            height: 480px;
        }}
        .mock-nav {{
            background: #1f2937; padding: 10px 14px;
            display: flex; justify-content: space-between; align-items: center;
            border-bottom: 1px solid var(--border);
        }}
        .nav-brand {{ font-size: 12px; font-weight: 600; }}
        .nav-dots span {{
            display: inline-block; width: 6px; height: 6px; border-radius: 50%;
            background: #4b5563; margin-left: 4px;
        }}
        .mock-body {{ padding: 16px; }}
        .mock-kpi-row {{ display: flex; gap: 8px; margin-bottom: 16px; }}
        .kpi-box {{
            flex: 1; background: #1f2937; padding: 10px; border-radius: 8px;
        }}
        .kpi-box h3 {{ font-size: 10px; color: var(--text-muted); text-transform: uppercase; }}
        .kpi-box p {{ font-size: 14px; font-weight: 700; color: #10b981; margin-top: 4px; }}
        .mock-card {{
            background: #1f2937; border-radius: 8px; padding: 14px;
        }}
        .mock-card h4 {{ font-size: 13px; margin-bottom: 8px; }}
        .role-desc {{ font-size: 11px; color: var(--text-muted); line-height: 1.4; margin-bottom: 14px; }}
        .mock-action-btn {{
            background: var(--primary); color: #fff;
            padding: 8px 12px; border-radius: 6px; font-size: 11px; font-weight: 600;
            text-align: center; cursor: pointer;
            transition: transform 0.1s ease;
        }}
        .mock-action-btn:active {{ transform: scale(0.97); }}
        .screen-footer {{ margin-top: 14px; font-size: 11px; color: var(--text-muted); line-height: 1.4; }}
    </style>
</head>
<body>
    <header>
        <div class="brand">
            <h1>{html.escape(project_name)}</h1>
            <span class="badge-count">{len(pages)} Screens Designed</span>
        </div>
        <div>
            <span style="font-size: 12px; color: var(--text-muted);">Interactive Flow Canvas — Powered by StitchMCP</span>
        </div>
    </header>
    <div class="canvas-row">
        {"".join(cards_html)}
    </div>
</body>
</html>
"""


def generate_stitch_spec(project_name: str, pages: list[dict[str, Any]]) -> str:
    """Generate backward-compatible FRONTEND_STITCH_SPEC.md."""
    lines = [
        f"# In-Depth Google Stitch Frontend Specification: `{project_name}`",
        "",
        "> **Generated by Antigravity Dynamic Vibecode Kit (Stitch Pipeline)**",
        "",
        "## 1. Google Stitch & Vibecode Kit Orchestration Pipeline",
        "```mermaid",
        "flowchart TD",
        "    Spec[\"PRD / Backend Spec\"] --> StitchPrompt[\"Page Stitch Prompt Generator\"]",
        "    StitchPrompt --> StitchMCP[\"StitchMCP Server\"]",
        "    StitchMCP --> Gen[\"generate_screen_from_text (Gemini 3.8 Flash)\"]",
        "    Gen --> Download[\"download_file (HTML & Screenshot)\"]",
        "    Download --> Scaffolder[\"Component Slicer & React Transformer\"]",
        "```",
        "",
        "## 2. Active Skills Roster for Frontend Build",
        "- **`ui-ux-designer`**: Crafts high-conversion, density-tuned Stitch prompts.",
        "- **`tailwind-design-system`**: Formulates `docs/DESIGN.md` tokens.",
        "- **`frontend-developer`**: Slices generated Stitch HTML into modular React components.",
        "- **`react-state-management`**: Wires React Hook Form, TanStack Query, and Zod schemas.",
        "- **`ui-visual-validator`**: Verifies WCAG AA color contrast and responsiveness.",
        "",
        "## 3. Individual Page-by-Page Stitch Specifications",
        "",
    ]

    for idx, page in enumerate(pages, start=1):
        lines.extend([
            f"### 3.{idx} Page: `{page['route']}` — {page['title']}",
            f"> **Purpose:** {page.get('role', page.get('description', 'User interface'))}",
            "",
            "#### A. Google Stitch Prompt Specification",
            "```text",
            page["stitchPrompt"],
            "```",
            "",
            "#### B. StitchMCP Tool Execution Sequence",
            "```json",
            "call_mcp_tool(ServerName=\"StitchMCP\", ToolName=\"generate_screen_from_text\", Arguments={",
            "    \"projectId\": \"<stitch_project_id>\",",
            f"    \"prompt\": \"{page['stitchPrompt'][:120]}...\",",
            "    \"deviceType\": \"DESKTOP\",",
            "    \"modelId\": \"GEMINI_3_8_FLASH\"",
            "})",
            "```",
            "",
            "#### C. Modular Component Slicing Map",
            "| Component File | Role / Responsibility | Key Tailwind Classes |",
            "| :--- | :--- | :--- |",
        ])
        for c in page["components"]:
            lines.append(f"| `src/components/{c}.tsx` | Extracted from Stitch HTML | `flex items-center justify-between p-4 bg-white rounded-lg border border-slate-200` |")
        lines.append("")

    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate Google Stitch frontend specifications, DESIGN.md, and interactive preview.")
    parser.add_argument("--project-name", default="MyApplication", help="Name of product")
    parser.add_argument("--spec-file", default=None, help="Optional BACKEND_SPEC.md or PRD.md to extract routes from")
    parser.add_argument("--pages", default=None, help="Comma-separated explicit routes (e.g. '/feed,/profile,/checkout')")
    parser.add_argument("--theme-style", default="modern-clean", choices=list(UI_THEME_PRESETS.keys()), help="UI visual theme preset")
    parser.add_argument("--animation-style", default="smooth-spring", choices=list(ANIMATION_PROFILES.keys()), help="Mandatory animation profile")
    parser.add_argument("--icon-set", default="lucide-react", choices=list(ICON_SETS.keys()), help="Icon library")
    parser.add_argument("--font-family", default="plus-jakarta-sans", choices=list(FONT_PAIRINGS.keys()), help="Typography scale")
    parser.add_argument("--color-mode", default="dynamic-toggle", choices=["dynamic-toggle", "dark-mode", "light-mode"], help="Color appearance mode")
    parser.add_argument("--output-spec", default="docs/FRONTEND_STITCH_SPEC.md", help="Output specification markdown")
    parser.add_argument("--output-flow", default="docs/UI_FLOW_SPEC.md", help="Output UI/UX Screen Flow dossier")
    parser.add_argument("--output-design", default="docs/DESIGN.md", help="Output DESIGN.md file")
    parser.add_argument("--output-preview", default="stitch/preview/index.html", help="Output local interactive HTML canvas preview")
    parser.add_argument("--strict", "--no-fallback", action="store_true", dest="strict", help="Fail fast if no pages or spec-file provided; zero fallback data")
    args = parser.parse_args(argv)

    project_name = args.project_name
    custom_pages: list[dict[str, Any]] = []

    # 1. Check explicit --pages
    if args.pages:
        for r in [p.strip() for p in args.pages.split(",") if p.strip()]:
            clean_name = r.strip("/").replace("/", "_").replace("[", "").replace("]", "") or "home"
            comp_base = "".join(w.capitalize() for w in clean_name.split("_"))
            custom_pages.append({
                "route": r,
                "title": f"{comp_base} Screen",
                "role": f"User interface for route {r} in {project_name}.",
                "components": [f"{comp_base}Shell", f"{comp_base}View", f"{comp_base}Form"],
                "apiEndpoints": [f"GET /api{r if r != '/' else '/items'}"],
                "stateHooks": [f"use{comp_base}Query"],
                "emptyState": f"Zero-data state for {comp_base} with call-to-action.",
                "populatedState": f"Active interactive view for {comp_base}.",
                "navigationTriggers": f"Interactions on {comp_base} navigate across routes.",
                "stitchPrompt": (
                    f"Production desktop interface for {project_name} at route {r}. "
                    "Clean top navigation, header with title, search input, and primary action button. "
                    "Central content area with interactive data view and responsive layout, Tailwind CSS, animated micro-interactions."
                ),
            })

    # 2. Check --spec-file if no explicit pages
    if not custom_pages and args.spec_file and Path(args.spec_file).is_file():
        try:
            content = Path(args.spec_file).read_text(encoding="utf-8")
            routes = re.findall(r"Page:\s*`([^`]+)`", content)
            if routes:
                print(f"Extracted {len(routes)} custom routes from {args.spec_file}")
                for r in sorted(set(routes)):
                    clean_name = r.strip("/").replace("/", "_").replace("[", "").replace("]", "") or "home"
                    comp_base = "".join(w.capitalize() for w in clean_name.split("_"))
                    custom_pages.append({
                        "route": r,
                        "title": f"{comp_base} View",
                        "role": f"Interface for {r} in {project_name}.",
                        "components": [f"{comp_base}Shell", f"{comp_base}Table", f"{comp_base}Form"],
                        "apiEndpoints": [f"GET /api{r if r != '/' else '/items'}"],
                        "stateHooks": [f"use{comp_base}Query"],
                        "emptyState": f"Empty state for {r} with welcoming prompt.",
                        "populatedState": f"Populated grid and cards for {r}.",
                        "navigationTriggers": f"Clicking actions navigates to related detail pages.",
                        "stitchPrompt": (
                            f"Production desktop interface for {project_name} at route {r}. "
                            "Clean top navigation, header with title, search input, and primary action button. "
                            "Central content area with interactive data view and responsive layout, Tailwind CSS, animated micro-interactions."
                        ),
                    })
        except Exception as e:
            print(f"Notice: Could not parse spec file: {e}")

    if args.strict and not custom_pages:
        sys.stderr.write(
            "Error (Strict Mode): No explicit --pages or valid --spec-file provided.\n"
            "Verification failed: Refusing to generate synthetic fallback pages in strict mode.\n"
        )
        return 1

    pages = custom_pages if custom_pages else generate_default_pages(project_name)

    options = {
        "themeStyle": args.theme_style,
        "animationStyle": args.animation_style,
        "iconSet": args.icon_set,
        "fontFamily": args.font_family,
        "colorMode": args.color_mode,
    }

    # 1. Output FRONTEND_STITCH_SPEC.md
    out_spec = Path(args.output_spec).resolve()
    out_spec.parent.mkdir(parents=True, exist_ok=True)
    out_spec.write_text(generate_stitch_spec(project_name, pages), encoding="utf-8")

    # 2. Output UI_FLOW_SPEC.md
    out_flow = Path(args.output_flow).resolve()
    out_flow.parent.mkdir(parents=True, exist_ok=True)
    out_flow.write_text(generate_ui_flow_spec(project_name, pages, options), encoding="utf-8")

    # 3. Output DESIGN.md
    out_design = Path(args.output_design).resolve()
    out_design.parent.mkdir(parents=True, exist_ok=True)
    out_design.write_text(generate_design_md(project_name, options), encoding="utf-8")

    # 4. Output local interactive preview canvas HTML
    out_preview = Path(args.output_preview).resolve()
    out_preview.parent.mkdir(parents=True, exist_ok=True)
    out_preview.write_text(generate_local_preview_canvas(project_name, pages, options), encoding="utf-8")

    print(f"✅ Generated UI Flow Blueprint: {out_flow}")
    print(f"✅ Generated Stitch Frontend Specification: {out_spec}")
    print(f"✅ Generated Stitch Design Tokens: {out_design}")
    print(f"✅ Generated Local Interactive Preview Canvas: {out_preview}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
