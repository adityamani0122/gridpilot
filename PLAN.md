# GridPilot Pro — Engineering Roadmap

**GridPilot Pro** is a 100% browser-native, zero-upload Agentic Data & Reconciliation Workbench built for the **Open Agentic Web Challenge** (Cognizant AI Lab, MIT Media Lab NANDA, Mozilla).

## Core Architecture Principles
- **Zero-Upload Local Engine:** Raw datasets never leave the browser. Only compact schema metadata, column profiles, and synthetic samples ever cross the BYOK LLM boundary.
- **Open Agentic Web Native:** Declares capabilities via `/.well-known/agent-network.json` and exposes inbound A2A entry points via WebMCP (`navigator.modelContext`), URL hash deep-links (`/#task={tool}&payload={b64}`), and `window.postMessage`.
- **Strict UI Mutation Boundary (`opBus`):** Agents never touch the DOM directly. Every UI change is a Zod-validated operation dispatched through `opBus` into Zustand and recorded for deterministic, zero-API-call replay.
- **Bring Your Own Key (BYOK):** Unified OpenAI-compatible client supporting OpenAI, Gemini, Groq, OpenRouter, and Custom/Mozilla Otari endpoints. Credentials stay strictly in `sessionStorage`.

---

## 5-Phase Implementation Plan

### Phase 1 — Shared Open Agentic Web Backbone & Modern Workbench UI Shell *(Complete)*
- Tailwind CSS v4 + Vite setup and dark-slate Linear/Supabase-inspired workbench layout.
- Spec-compliant `public/.well-known/agent-network.json` with 4 specialized agents (`profiler`, `sql_architect`, `auditor`, `visualizer`) and 6 JSON-Schema tools.
- Unified BYOK LLM adapter (`src/runtime/llmAdapter.ts`) with dynamic `/models` discovery, `sessionStorage` persistence, and latency connection test.
- Typed Zod `opBus` + deterministic `replayLastRun()` engine (`src/runtime/opBus.ts`) and Zustand store (`src/store/useGridStore.ts`).
- Browser agent runtime (`src/runtime/agentRuntime.ts`) with live BYOK tool loop + built-in 5-step simulated multi-agent workflow.
- Inbound A2A adapters (`src/runtime/webmcp.ts`) for `navigator.modelContext`, `#task=` hash deep-links, and `window.postMessage`.
- Workbench UI components: `TopBar`, `BYOKDrawer`, `SpecInspector`, `DataGrid` (4-tab shell), `AgentConsole`.

### Phase 2 — DuckDB-WASM Engine & Virtualized Grid *(Complete)*
- Implement `src/engine/duckdbClient.ts` with singleton `@duckdb/duckdb-wasm` initialization, CSV/Parquet/XLSX ingestion (`xlsx`), and safe read/write SQL execution.
- Upgrade `DataGrid` with `@tanstack/react-table` + `@tanstack/react-virtual` for 100k+ row smooth scrolling, column sorting, type badges, and drag-and-drop multi-file upload.
- Wire real DuckDB query outputs into the grid state and active table switcher.

### Phase 3 — Profiler + PII Scrubber + Self-Healing SQL Architect *(Complete)*
- Implement `src/engine/profiler.ts` to compute zero-row-leakage schema summaries (null %, distinct counts, min/max, regex PII detectors for email/SSN/phone/card).
- Wire `profile_data`, `scrub_pii`, and `clean_table` tools to execute real DuckDB SQL transformations.
- Add self-healing SQL execution loop: catch DuckDB SQL errors and feed the error + schema back to `sql_architect` for automatic retry (max 3 attempts).

### Phase 4 — Multi-File Reconciliation + Anomaly Auditor *(Complete)*
- Wire `reconcile_files` for cross-table fuzzy/key joins (e.g., Bank Statement vs. Ledger vs. Payouts), surfacing matched, missing, and amount-mismatch records in the **Discrepancies** tab.
- Wire `detect_anomalies` using statistical z-score / IQR / duplicate / Benford checks inside DuckDB-WASM, applying live `highlightRows` ops (`red`, `amber`, `green`) with auditable reasoning.
- Support optional outbound rule-pack fetching (`external_networks`) for tax/FX validation.

### Phase 5 — Auto-Charts + Recipe Export + Live Demo Datasets & Polish *(Complete)*
- Wire `visualizer` agent outputs into interactive `recharts` visualizations in the **Charts** tab.
- Implement `src/engine/exporters.ts` for `export_recipe` (reproducible SQL + JSON transformation pipeline, cleaned CSV/XLSX/Parquet download).
- Bundle curated local demo datasets (e.g., SaaS Stripe-vs-Ledger reconciliation with injected PII & anomalies) for one-click judging demos and final UX polish.
