# GridPilot Pro

**100% browser-native, zero-upload Agentic Data & Reconciliation Workbench** built for the **Open Agentic Web Challenge** *(Cognizant AI Lab, MIT Media Lab NANDA, Mozilla)*.

> **Privacy Guarantee:** `0 rows sent to cloud`. All CSV, Excel (`.xlsx`), JSON, and Parquet ingestion, PII masking, SQL transforms, multi-table reconciliation, Z-score anomaly scans, aggregated charts, and exports run **100% locally inside in-browser DuckDB-WASM**. When a BYOK LLM key is connected, only compact schema metadata and 5 locally masked sample rows ever leave the browser.

---

## Architecture

```text
+-----------------------------------------------------------------------------+
|                        Browser Workbench (React + Vite)                     |
|  TopBar (Privacy Counter) · Virtualized Grid (100k+ rows) · Assistant Feed  |
+--------------------------------------+--------------------------------------+
                                       |
                      Strict Typed UI Mutation Boundary
                                       v
+-----------------------------------------------------------------------------+
|                     Zod-Validated opBus + Replay Engine                     |
|  setActiveTab · addAgentLog · highlightRows · setDiscrepancyReport · replay |
+--------------------------------------+--------------------------------------+
                                       |
                                       v
+-----------------------------------------------------------------------------+
|                     Browser Agent Runtime & A2A Layer                       |
|  Orchestrator · Profiler · Self-Healing SQL Architect · Auditor · Visualizer|
|  Inbound A2A: /.well-known/agent-network.json · WebMCP · #task= · postMsg   |
+-------------------+--------------------------------------+------------------+
                    |                                      |
      100% Local Data Execution                Schema + 5 Masked Samples Only
                    v                                      v
+---------------------------------------+   +---------------------------------+
|         In-Browser DuckDB-WASM        |   |   BYOK OpenAI-Compatible Client |
|  CSV/XLSX/JSON/Parquet · Snapshots    |   |  OpenAI · Gemini · Groq · OR ·  |
|  Profiler · PII Mask · Reconcile ·    |   |  Custom / Mozilla Otari         |
|  Z-Score Auditor · GROUP BY Charts    |   |  (Keys in sessionStorage only)  |
+---------------------------------------+   +---------------------------------+
```

---

## Key Capabilities

- **In-Browser DuckDB-WASM & Virtualized Grid:** Drop multiple `.csv`, `.xlsx`, `.json`, or `.parquet` files at once and scroll 100k+ rows smoothly via `@tanstack/react-table` + `@tanstack/react-virtual`.
- **Immutable Snapshots & Natural-Language Rollback:** Every SQL transformation creates a versioned staging table (`__v1`, `__v2`, …) with instant **Undo / Redo** buttons and smart prompt interception (*"revert PII masking from data"*, *"undo"*, *"redo"*).
- **Deterministic Local Profiler & 1-Click PII Scrubber:** Zero-API-call scanning for nulls, exact/ID duplicates, mixed date formats, whitespace anomalies, and PII (`email`, `phone`, `person_name`, `PAN`, `Aadhaar`, `SSN`) with undoable SQL masking.
- **Self-Healing BYOK SQL Architect:** Generates read-only DuckDB `SELECT` queries from schema metadata only and automatically repairs SQL syntax/type errors (up to 2 auto-retries).
- **Multi-File Reconciliation & Statistical Anomaly Auditor:** Auto-infers join keys and fee columns to materialize `reconciliation_audit` (`Matched`, `Missing Payout`, `Amount Variance`, `Duplicate Payout`), runs Z-score (`|z| ≥ 2.5`) + IQR outlier detection, and jumps straight to flagged rows via **`Inspect Row →`**.
- **Auto-Charts & Local Export Center:** DuckDB `GROUP BY` analytics cards plus browser-local downloads for `.csv`, `.xlsx`, **Multi-Sheet Audit Workbooks** (`Cleaned_Data`, `Reconciliation_Audit`, `Discrepancies`), reproducible `.sql` pipelines, and `.json` audit recipes.
- **Deterministic Replay (Demo Insurance):** Replays recorded `opBus` runs step-by-step with zero LLM API calls.

---

## Open Agentic Web Compliance

- **Discovery Manifest:** [`public/.well-known/agent-network.json`](public/.well-known/agent-network.json) linked via `<link rel="agent-network" href="/.well-known/agent-network.json" />` in `index.html` and inspectable live via the **Spec** modal.
- **WebMCP:** Automatically registers declared JSON-Schema tools with `navigator.modelContext` when supported by the browser.
- **URL Hash Deep-Links:** Invoke tools directly via `/#task=<tool>&payload=<base64-json>`.
- **Cross-Window `postMessage`:** Accepts `{ type: "GRIDPILOT_INVOKE", tool, args, requestId }` and returns `{ type: "GRIDPILOT_RESULT", requestId, result }`. Verify in 1 click inside **Spec → Send Test postMessage A2A Call**.

---

## Local Development

```bash
npm install
npm run dev
```

Build & lint verification:

```bash
npm run build
npm run lint
```

---

## 60-Second Live Demo Walkthrough

1. Click **Load Sample Files** to load bundled `store_orders.csv` (300 rows) and `upi_payouts.csv` (284 rows) directly into in-browser DuckDB-WASM.
2. Click **Profile Table** → detects 3 PII columns (`customer_name`, `customer_email`, `customer_phone`), 10 duplicate `order_id`s, mixed date formats, and whitespace issues in milliseconds with 0 API calls.
3. Click **Mask PII** → masks sensitive fields live into snapshot `v1`. Type **"revert PII masking from data"** in the Assistant prompt bar to watch GridPilot roll back cleanly to unmasked `v0`.
4. Click **Reconcile Tables** → materializes `reconciliation_audit`, displays the 4-metric KPI strip (`94.9% Match Rate`, `8 Missing Payouts`, `5 Amount Variances`, `2 Duplicate Payouts`), and lets you click **Inspect Row →** to jump directly to any flagged row.
5. Switch to `store_orders` and click **Scan Anomalies** → surfaces 3 high-severity statistical amount outliers (`+12.1σ`, `+9.6σ`, `+7.0σ`) merged alongside reconciliation findings in **Discrepancies**.
6. Explore **Charts** (live DuckDB `GROUP BY` cards), **Recipe** (reproducible SQL & JSON), **Export ▾** (CSV, Excel, 3-sheet Audit Workbook, SQL, JSON), **Spec** (live `postMessage` A2A test), and **Replay** (zero-API playback).
