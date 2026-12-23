# Changelog

## Unreleased / v1.0.0 Alignments (2026-12-24)

- **Plan A1 `.h2a` Hidden Bridge Isolation**:
  - Switched `customEditors[0]` in `orca-plugin.json` to `extensions: [".h2a"]` and `priority: "default"`, keeping all real user experience cards under `~/.orca/experience/*.md` completely untouched while preventing clashes with standard `.md` editors.
  - Added bidirectional `.md` ↔ `.h2a` sync in `src/core/bridge.mjs` with safe cleanup of legacy `.md` bridge mirrors inside `.experience-bridge/` only, and unified all `exp.openEditor` paths through the `.h2a` bridge.
  - Hardened `pickFocusedBridgeWorkspace` (staying in the focused non-git Bot folder workspace via `workspace.readContext`), made `ensureGitExclude` non-throwing on broken/read-only `.git` paths, and cleaned strict JSON responses in `src/worker.ts`.
- **Custom 128×128 Icon**: Added `assets/icon.png` and registered it on both top-level `icon` and `customEditors[0].icon` in `orca-plugin.json`.
- **Mobile & Narrow-Viewport Responsive Polish**:
  - Upgraded `src/core/renderer.mjs` mobile inline cards with touch-friendly capsule command buttons and `@media (max-width: 430px)` wrapping rules.
  - Added responsive `@media` & coarse-pointer touch rules in `src/editor.html` and `src/panel.html` so toolbars, section headers, composer actions, and filter rows wrap cleanly without horizontal overflow.

## v1.0.0 (2026-12-21)

- **Brand & Architecture**: Initial public release of **H2A-Playbook** (`Human↔Agent` & `Agent↔Agent` self-evolving collaboration playbook plugin for Orca).
- **Two-layer Governance**: Invariant H2A Charter separated from evolvable `kit/POLICY.md` strategy file (tracked in local Git snapshots).
- **Cold-start Starter Kit**: Includes 3 real, privacy-clean starter cards (`EXP-001`, `EXP-002`, calibrated `EXP-003`) injected only when `~/.orca/experience/` is empty (never overwrites existing cards).
- **Desktop Three-pane Workbench**:
  - Decluttered right-sidebar manager (`36px` single-row filter with pinned tag toggle & archive switch, collapsible tag drawer, single-line `+N` tags, `.clamp-2` 2-line rules, `.is-active` indicator).
  - Wide-screen center custom editor (`44px` single-row topbar, `审阅 | 源码` toggle, per-section 1-to-1 anchored suggestion composer, worktree-safe `.experience-bridge/` sync excluded via `.git/info/exclude`).
  - Settings modal (`⚙`) with one-click weekly auto-optimize toggle (Monday 23:30 `Asia/Shanghai`) and configurable `botName` readiness check.
- **Zero-dep 6-Tool Local MCP (`h2a_playbook`) & CLIs**: `exp_list`, `exp_get`, `exp_active_context`, `exp_commit`, `exp_undo`, `exp_render_card` sharing `src/core/`.
- **Progressive Mobile `::orca-visual` Cards**: Slim header, 1-row scrollable theme strip, collapsible tag filter, native zero-JS `<details>` card expansion fallback, and on-demand auto-sizing copy box.
- **Cross-agent Packaging**: Root-flattened manifest layout compatible with Orca, Claude Code (`.claude-plugin/`), and Codex (`.codex-plugin/` + `.mcp.json`).
