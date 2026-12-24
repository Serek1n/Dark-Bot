# Unified Project Planning Architecture (UPPA-MD)

**Version:** 2.0.0  
**Format:** Plain-Text Markdown (`.md`)  
**Scope:** Domain-agnostic project planning framework for synthesizing competing specifications into executable Work Packages, governed by orthogonal epistemic states and verifiable execution math.

---

## 1. Core Invariants & Editorial Hygiene

Project plans fail from **premature precision** (forcing unresolved engineering assumptions into rigid dates) and **single-track blindness** (listing tasks while ignoring collisions between technical, regulatory, and supply constraints). UPPA-MD enforces four structural invariants:

1. **Tool Independence:** Plans live in CommonMark + GitHub Flavored Markdown (GFM), versioned in Git and readable in raw terminal output without Jira, MS Project, or proprietary databases.
2. **Orthogonal State Discipline:** Maturity (`draft` vs. `frozen`), cognitive mode (`analysis` vs. `execution`), and abstraction scale (`macro` vs. `detailed`) are declared explicitly—never conflated.
3. **Physics Over Ritual:** Planning tracks dependency topology, capacity-bounded durations, procurement lead times, unit economics, and irreversible commitments (*One-Way Doors*)—never ceremony theater.
4. **Traceable Spec Synthesis:** Every Work Package exists solely to satisfy normalized requirements or resolve specification collisions. Unanchored work is scope creep and is purged.

### 1.1. Anti-Cliché Replacement Table

| Prohibited Cliché | Structural Defect | Exact UPPA-MD Term |
| :--- | :--- | :--- |
| *"Stakeholder alignment / buy-in"* | Obscures decision authority | **Sign-off Gate (`GATE-XX`) / Precedence Rule** |
| *"Synergistic / cross-functional"* | Hides missing interface ownership | **Interface Handoff Contract (`IHC`)** |
| *"Velocity / sprint cadence"* | Confuses calendar slices with physical dependencies | **Dependency DAG / Lead Time / Capacity Ratio** |
| *"Low-hanging fruit / quick win"* | Encourages out-of-order optimization | **Unblocked Leaf Node / Early Risk Probe** |
| *"ASAP / best-effort / flexible"* | Unverifiable commitment | **Three-Point Bound (`[O/N/P]`) / Hard Cutoff** |
| *"Holistic roadmap / empowerment"* | Narrative filler lacking exit state | **`WP-XX` / `PROC-XX` with Binary Exit Criteria** |

---

## 2. Epistemic Taxonomy (Three Orthogonal Axes)

Rather than collapsing maturity, genre, and zoom level into a single tag list, every UPPA-MD file declares **three orthogonal metadata axes** in its YAML frontmatter:

| Axis | Permitted Values | Semantic Meaning |
| :--- | :--- | :--- |
| **`doc_mode`** | `analysis` \| `execution` \| `hybrid` | **Cognitive genre.** `analysis`: feasibility, spec collisions, cost/risk trade-offs. `execution`: concrete `WP`/`PROC` nodes, DAG edges, gates. `hybrid`: contains both, strictly partitioned into dedicated top-level sections. |
| **`granularity`** | `macro` \| `detailed` | **Zoom level.** `macro`: phases, gates, coarse resource/cost envelopes (max 3 heading levels). `detailed`: atomic Work Packages, procurement orders, mathematical proofs, buffer ledgers. |
| **`maturity`** | `draft` \| `frozen` | **Authority.** `draft`: mutable hypotheses, open `[OPT]` branches, `[TBD]`/`[TBR]` placeholders allowed. `frozen`: binding operational baseline; zero unresolved tokens permitted. |

### 2.1. Standard Profile Presets

Combining the three axes yields clean, unambiguous operational profiles:

| Profile Name | `doc_mode` | `granularity` | `maturity` | Practical Role |
| :--- | :--- | :--- | :--- | :--- |
| **Analytical Reconnaissance** | `analysis` | `detailed` | `draft` | Pre-planning feasibility audit; exposes spec collisions and bottlenecks before committing effort. |
| **Macro Execution Blueprint** | `execution` | `macro` | `frozen` | High-altitude phase sequence, irreversible gates, and non-allocated reserves. Zero micro-tasks. |
| **Tentative Execution Sketch** | `execution` | `detailed` | `draft` | Provisional DAG and Work Packages with open branches pending quotes or test data. |
| **Hardened Execution Baseline** | `execution` | `detailed` | `frozen` | Binding operational machinery. Ready for execution and automated linting. |
| **Master Control Index** | `hybrid` | `macro` | `draft` \| `frozen` | Top-level registry, resource capacity, unit-volume targets (`EAU`), and sub-document state matrix. |

### 2.2. State Hygiene & Validation Rules

1. **Strict `frozen` Invariant (Zero Leakage):** If a file declares `maturity: frozen`, **zero** `[TBD ...]`, `[TBR ...]`, `[OPT ...]` tokens and **zero** `[DRAFT]` subsection overrides may appear anywhere inside that file. If any section remains mutable, the entire file **must** declare `maturity: draft` (optionally listing ratified sections under `frozen_sections:` in YAML).
2. **`macro` Depth Ceiling:** Files with `granularity: macro` must not exceed three Markdown heading levels (`#`, `##`, `###`) and must never list component dimensions or task-level assignments.
3. **`hybrid` Partition Rule:** In `doc_mode: hybrid` files, analytical rationale and binding execution rules must never share a paragraph or list item; separate them into distinct top-level sections tagged `[ANALYSIS]` and `[EXECUTION]`.

---

## 3. Syntactic Kernel & Dual-Standard Adapter

UPPA-MD mirrors the syntactic conventions of **UDS-SDP (v2)** 1-to-1 so both frameworks operate seamlessly inside the same Git repository without an external core dependency.

### 3.1. Plain-Text Ergonomics & Formatting Discipline

* **Markdown Subset:** Strict CommonMark + GFM tables + Mermaid/ASCII diagrams.
* **Tables vs. Structured Cards:** Keep GFM tables strictly to **<= 5 narrow columns** (registries, phase summaries, buffer ledgers). Dense records (`WP-XX`, `PROC-XX`, `COL-XX`, `DEC-XX`) **must** use structured `###` headings with bulleted `Key: Value` fields so raw terminal `cat` and `git diff` stay clean and single-line edits do not pollute entire table rows.

### 3.2. YAML Frontmatter & Token Grammar

Every UPPA-MD file opens with minimal YAML metadata:

```yaml
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Execution DAG
doc_role: execution-dag          # master-control | macro-blueprint | spec-collisions | execution-dag | risk-buffers | decision-ledger
doc_mode: execution              # analysis | execution | hybrid
granularity: detailed            # macro | detailed
maturity: frozen                 # draft | frozen
version: 1.0.0
target_eau: 500/yr (1500 3-yr)   # Required for NRE vs. COGS trade-offs (omit or N/A for one-off/software)
inherited_specs:
  - CLI-TS-402 (v3.1)
  - REG-IEC-61010-1 (Ed 3.0)
---
```

**Unified Inline Tokens (Mirrored with UDS-SDP v2):**
* `[TBD | Owner | YYYY-MM-DD | Default: <fallback>]` — Missing external input. When paired with a `Default:` clause and past deadline without client counter-order, converts via `DEC-XX` into a formal assumption.
* `[TBR | Owner | Target/Condition]` — Preliminary engineering value pending test/simulation.
* `[OPT-A vs OPT-B | By: YYYY-MM-DD]` — Mutually exclusive branch (`maturity: draft` only).
* `[N/A | Reason]` — Conscious exclusion proving evaluation occurred.

**Standard Callout Tags:** `[!NOTE]`, `[!ASSUMPTION]`, `[!COLLISION]`, `[!DEVIATION]`, `[!RISK]`.

### 3.3. Operating Modes: Standalone vs. Paired with UDS-SDP

| Function | Standalone Mode (`UPPA-MD` Only) | Paired Mode (`UPPA-MD` + `UDS-SDP v2`) |
| :--- | :--- | :--- |
| **Requirement Normalization** | Handled via `inherited_specs` prefixes (`CLI-§`, `REG-§`) inside `02-SPEC-COLLISIONS.md`. | **Owned by `UDS-SDP`** (`01-SPEC-NORMALIZATION.md` / Format C Triage). `UPPA-MD` consumes atomic `REQ-XX` and `ASM-XX` IDs without re-parsing raw TS text. |
| **Multi-Spec Collisions** | **Owned by `UPPA-MD`** (`02-SPEC-COLLISIONS.md`). | **Owned by `UPPA-MD`**. Collisions resolve trade-offs *between* `REQ-XX` and internal/regulatory constraints (`MFG`, `REG`, `SW`). |
| **Decision & Deviation Ledger** | Stored in `99-DECISION-LEDGER.md`. | **Single shared ledger** (`99-DECISION-LEDGER.md` / UDS Block 8). Every entry tags scope: `[PRODUCT]`, `[PLAN]`, or `[BOTH]`. |
| **Deliverable Outputs** | Defined directly in `WP-XX` `Outputs:`. | `WP-XX` `Outputs:` explicitly map to `UDS-SDP` targets (e.g., `Feeds UDS Block 3`, `Block 6`, `Format D`). |

---

## 4. Multi-Specification Synthesis & Unit Economics

Projects break at seams where independent specifications collide. UPPA-MD resolves collisions deterministically using a declared **Lexicographical Precedence Order**:

1. **Tier 1 — `PHYS`:** Physical, thermodynamic, chemical, and information-theoretic laws *(non-negotiable)*.
2. **Tier 2 — `REG`:** Statutory, safety, EMC, privacy, and environmental mandates.
3. **Tier 3 — `CLI`:** Client functional, interface, and performance specifications (or `UDS-SDP` `REQ-XX`).
4. **Tier 4 — `MFG`:** Manufacturing tolerances, component lead times, tooling, and internal operational capacity.
5. **Tier 5 — `SW` / `PREF`:** Internal software baselines, maintainability guidelines, cost/finish preferences *(position configurable per domain, e.g., cryptographic mandates may sit in Tier 2/3)*.

### 4.1. Synthesis Pipeline & `NRE vs. COGS` Rule

```text
  [Raw Specs / UDS REQ-XX] ─► [Collision Analysis: COL-XX] ─► [DEC-XX Resolution] ─► [WP-XX / PROC-XX Allocation]
                                   (analysis / draft)           (99-DECISION-LEDGER)       (execution / frozen)
```

* **Spec Ancestry Invariant:** Every `WP-XX` and `PROC-XX` must declare `Allocates:` pointing to at least one `REQ-XX`, raw spec clause, or `COL-XX`. Unanchored work is rejected.
* **Unit-Economics Rule:** Whenever a `COL-XX` branch trades recurring unit cost (`COGS`) against non-recurring engineering/tooling (`NRE`), the analysis **must** evaluate total amortized impact across `target_eau`:  
  $$\text{Effective Unit Delta} = \Delta\text{COGS} + \frac{\Delta\text{NRE}}{\text{Target Volume}}$$

---

## 5. Execution, Resource & Rework Physics

### 5.1. Node Archetypes (`WP-XX` vs. `PROC-XX`)

Split internal creation from external supply-chain waiting:
* **`WP-XX` (Work Package):** Internal engineering, assembly, or verification work bounded by human/equipment capacity.
* **`PROC-XX` (Long-Lead Procurement):** External vendor orders, NRE bookings, or regulatory lab slots where elapsed lead time dominates effort and capital is put at risk prior to full design freeze. Must declare `Vendor Lead Time`, `Sunk Cost Risk`, `Order Trigger`, and `Cancellation Cutoff`.

### 5.2. Dependency Edges & Resource Capacity Math

Dependencies must carry explicit types:
* **`HARD-PHYS`:** Physical or logical impossibility to start prior to predecessor completion.
* **`INFO-GATE`:** Blocked on an analytical decision, collision closure, or formal `GATE-XX` sign-off.
* **`RES-CONT(<Role/Asset>)`:** Logically independent tasks serialized because they share a scarce person or lab asset.

**Capacity Sanity Invariant:** Every `00-PROJECT-CONTROL.md` (in Full Profile) declares a **Resource Capacity Matrix** (`Role`, `Allocation %`, `Daily Hours = 8h * Allocation`). Every `WP-XX` must satisfy:
$$\text{Elapsed Duration (workdays)} \ge \frac{\text{Effort (hours)}}{8 \times \text{Allocation Ratio}}$$
*(Example: `32h` effort assigned to an engineer at `50%` allocation requires `>= 8 workdays`, never `5 days`.)*

### 5.3. Live Tracking, Buffer Burn & Gate Failure Loops

* **Live Execution Fields:** Once execution begins, `WP-XX` and `PROC-XX` track `Status` (`NOT_STARTED | IN_PROGRESS | BLOCKED | FAILED_GATE | DONE`) and `Actuals` (`Effort / Elapsed`).
* **Concentrated Buffers (`BUF-XX`):** Do not pad individual tasks with hidden margins. Keep nominal estimates at ~50% median confidence and concentrate reserves in `04-RISK-BUFFERS.md` directly ahead of One-Way Doors (`GATE-XX`). Track `Initial`, `Consumed`, `Remaining`, and explicit **Trigger Thresholds** (e.g., `>= 50% burn -> scope/mitigation review`; `100% burn -> mandatory re-baseline`).
* **Failed Gate Loopback (Preserving DAG Acyclicity):** Never rewrite or reset a failed `WP` in place. When a verification gate fails:
  1. Mark the failing node(s) `FAILED_GATE` (immutable historical audit trail).
  2. Log root cause and reserve drawdown in `99-DECISION-LEDGER.md`.
  3. Append versioned rework nodes (`WP-04.r2 -> WP-05.r2 -> WP-08.r2`) feeding the re-scheduled `GATE-XX`.

---

## 6. Repository Architecture, Applicability Tiers & Linter Rules

### 6.1. Applicability Thresholds (Preventing Reverse Bureaucracy)

| Criterion | **Lite Profile** *(Single-File Plan)* | **Full Profile** *(Modular Directory)* |
| :--- | :--- | :--- |
| **When to Use** | `< 4 weeks`, `1–2 contributors`, low capital risk | `>= 4 weeks`, multi-discipline, external contracts, or capital NRE |
| **Structure** | Single `PLAN-<ID>.md` file | 6-file directory (see tree below) |
| **Required Elements** | Precedence, `COL-XX`, `WP-XX` cards, `DEC-XX` log | Full `00..99` split, Resource Capacity Matrix, `PROC-XX`, `BUF-XX` ledger |
| **Optional / Omitted** | Separate `PROC-XX` nodes, formal `Capacity` math, `04-RISK-BUFFERS.md` | *All core elements mandatory* |

**Full Profile Directory Layout:**

```text
PLAN-HELIOS-EDGE/
├── 00-PROJECT-CONTROL.md      # [hybrid | macro] Registry, EAU, Capacity Matrix, Sub-doc Topology
├── 01-MACRO-BLUEPRINT.md      # [execution | macro | frozen] Phases, One-Way Doors, Buffers
├── 02-SPEC-COLLISIONS.md      # [analysis | detailed | draft/frozen] Multi-Spec Collisions & NRE/COGS Math
├── 03-EXECUTION-DAG.md        # [execution | detailed | frozen] Hardened WP/PROC Cards, DAG, Live Status
├── 04-RISK-BUFFERS.md         # [hybrid | detailed] Failure Modes, Buffer Burn Ledger & Triggers
└── 99-DECISION-LEDGER.md      # Append-only Unified Decision & Deviation Log
```

### 6.2. Automated Validation Rules (Linter Specification)

A minimal Git pre-commit or CI script must pass all six checks:
1. **Maturity Gate:** If `maturity == frozen`, fail if regex matches `\[TBD|\[TBR|\[OPT|\[DRAFT\]`.
2. **Macro Ceiling:** If `granularity == macro`, fail if any heading depth `> 3` (`####`).
3. **Spec Ancestry:** Every `WP-XX` / `PROC-XX` must contain a non-empty `Allocates:` field referencing at least one valid `REQ-XX`, `COL-XX`, or spec prefix.
4. **Capacity Feasibility:** For every `WP-XX`, `Elapsed_Days * 8 * Owner_Allocation >= Effort_Hours`.
5. **Dangling Reference Check:** Every `COL-XX`, `DEC-XX`, `GATE-XX`, `BUF-XX`, and `WP-XX` referenced in text or Mermaid must resolve to an anchor definition.
6. **Table Width Hygiene:** Warn if any GFM table contains `> 5` columns or lines exceeding `140` characters.

---

## 7. Skeleton Templates (Copy-Paste Ready)

```markdown
### `COL-XX`: <Short Conflict Title> (`<Tier A>` vs. `<Tier B>`)
* **Status:** OPEN | RESOLVED (`-> DEC-XX`)
* **Colliding Clauses:** `<REQ-XX / Spec-§>` vs. `<Spec-§>`
* **Physics / Math Proof:** <Quantitative check demonstrating contradiction or limit>
* **Unit Economics (`EAU = N`):** <Delta COGS + Amortized NRE per unit>
* **Branches / Resolution:** `[OPT-A (...) vs OPT-B (...) | By: YYYY-MM-DD]` *(or final chosen path)*

### `WP-XX`: <Actionable Work Package Title>
* **Status:** NOT_STARTED | IN_PROGRESS | BLOCKED | FAILED_GATE | DONE
* **Allocates:** `<REQ-XX>`, `<COL-XX>`, `<Spec-§>`
* **Owner & Capacity:** `<Role>` (`<XX>%` allocation -> `<Y.Y>h/day`)
* **Estimate / Actuals:** `<Effort>h` effort / `<Elapsed>d` elapsed | Actual: `<-->`
* **Predecessors:** `<Node> (HARD-PHYS | INFO-GATE | RES-CONT(<Role>))`
* **Inputs:** <Concrete artifacts required to begin>
* **Outputs:** <Artifacts produced + UDS-SDP Block mapping if paired>
* **Exit Criterion:** <Binary, measurable pass/fail condition>

### `PROC-XX`: <Long-Lead Procurement / External Slot>
* **Status:** NOT_STARTED | ORDERED | IN_TRANSIT | RECEIVED | CANCELLED
* **Allocates:** `<REQ-XX / MFG-§>`
* **Trigger / Cutoff:** Order at `<GATE-XX>` | Cancellation cutoff: `<Date/Milestone>`
* **Lead Time & Risk:** `<N>d` vendor elapsed (`<M>h` internal) | Sunk Cost Risk: `$<Amount>` (`MOQ: <N>`)
* **Exit Criterion:** <Serialized stock / chamber booking confirmed in custody>

### `DEC-XX` (`YYYY-MM-DD`) — <Decision Title> `[PRODUCT | PLAN | BOTH]`
* **Trigger:** `<COL-XX / FAILED_GATE / TBD-Expired>`
* **Decision & Justification:** <Chosen resolution + quantitative reason>
* **Baseline Impact:** <Locks `WP-XX` / Updates `REQ-XX` / Draws `$X` from `BUF-XX`>
* **Authority:** <Approver role + external ref>
```

---

## 8. Reference Implementation: Project HELIOS-EDGE (Paired with `UDS-SDP v2`)

The dossier below demonstrates **Full Profile** planning in **Paired Mode** with `UDS-SDP v2` at `Week 02` transition into `Phase 1`. Notice how `Phase 1 & 2` (`03-EXECUTION-DAG.md`) are legally `frozen` because `COL-01..03` are closed (`DEC-01..03`), while `02-SPEC-COLLISIONS.md` remains `draft` due to `COL-04` gating `Phase 3`.

### File 1: `00-PROJECT-CONTROL.md` (`hybrid / macro / draft`)

```markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE Industrial Telemetry Gateway — Master Control
doc_role: master-control
doc_mode: hybrid
granularity: macro
maturity: draft
frozen_sections: [1. Precedence & Spec Registry, 2. Resource Capacity Matrix]
version: 1.1.0
target_eau: 500/yr (1500 3-yr horizon)
precedence_order: [PHYS, REG, CLI, MFG, SW]
uds_sdp_repo: ../SDP-2026-HELIOS/
---

# HELIOS-EDGE: Master Project Control `[HYBRID | MACRO | DRAFT]`

## 1. Precedence & Spec Registry `[FROZEN]`

| Prefix | Source Document | Lock / Rev | UDS-SDP Mapping |
| :--- | :--- | :--- | :--- |
| **`CLI`** | Helios Solar Telemetry TS | `CLI-TS-402 v3.1` | Normalized into `REQ-01..REQ-08` (`01-SPEC-NORMALIZATION.md`) |
| **`REG`** | IEC 61010-1 & IEC 61326-1 | `Ed 3.0` | Drives safety/EMC thresholds (`REQ-03`, `REQ-07`) |
| **`MFG`** | Internal EMS Assembly & Supply | `2026-Q1` | Constrains trace width (`0.125 mm`), mold draft, lead times |
| **`SW`** | Embedded Security & OTA Spec | `v2.4` | Constrains ECDSA mTLS & dual-bank rollback (`REQ-05`, `REQ-06`) |

## 2. Resource Capacity Matrix `[FROZEN]`

| Role Code | Function | Phase 1 (`W03–W06`) | Phase 2 (`W07–W12`) | Max Daily Capacity |
| :--- | :--- | :--- | :--- | :--- |
| **`ELEC`** | Lead Electrical Eng | `100%` (`8.0h/d`) | `100%` (`8.0h/d`) | Shared across PCB, jig, EVT lab |
| **`MECH`** | Mechanical / Thermal Eng | `50%` (`4.0h/d` — legacy split) | `100%` (`8.0h/d`) | Constrains parallel mechanical tasks in `W03–W06` |
| **`FW`** | Senior Embedded SW Eng | `100%` (`8.0h/d`) | `100%` (`8.0h/d`) | Dedicated through `GATE-03` |

## 3. Sub-Document State Topology `[DRAFT]`

| File | Mode / Scale / Maturity | Scope & Blocking Items |
| :--- | :--- | :--- |
| `01-MACRO-BLUEPRINT.md` | `execution / macro / frozen` | Phases `P0–P3`, Gates `GATE-01..04`, Reserves `BUF-01..02` |
| `02-SPEC-COLLISIONS.md` | `analysis / detailed / draft` | `COL-01..03` resolved; **`COL-04`** open (blocks `GATE-03` Phase 3 tooling) |
| `03-EXECUTION-DAG.md` | `execution / detailed / frozen` | Locked WPs/PROCs for `Phase 1 & Phase 2` (`W03–W12`) |
| `04-RISK-BUFFERS.md` | `hybrid / detailed / frozen` | Active buffer ledger and FMEA triggers for `Phase 1 & Phase 2` |
| `99-DECISION-LEDGER.md` | `analysis / detailed / frozen` | Append-only unified log (`DEC-01..03` committed) |
```

---

### File 2: `01-MACRO-BLUEPRINT.md` (`execution / macro / frozen`)

```markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Macro Execution Blueprint
doc_role: macro-blueprint
doc_mode: execution
granularity: macro
maturity: frozen
version: 1.0.0
---

# Macro Execution Blueprint `[EXECUTION | MACRO | FROZEN]`

## 1. System Boundary

* **In Scope:** Main + Isolated RS-485 PCBAs, IP67 Die-Cast/Machined Enclosure, Bootloader + RTOS Firmware, Pre-Compliance EMC Pack, Production Test Jig.
* **Out of Scope:** Cloud MQTT broker, external field wiring harnesses, cellular SIM contracts.

## 2. Phase Sequence & One-Way Doors

```mermaid
flowchart LR
    P0[P0: Synthesis W01-W02] -->|GATE-01: Specs & P1 Locked| P1[P1: Core Eng W03-W06]
    P1 -->|GATE-02: EVT Freeze| P2[P2: EVT & Lab W07-W12]
    P2 -->|GATE-03: Tooling Unlock| P3[P3: DVT & Pilot W13-W18]
    P3 -->|GATE-04: Handover| REL((UDS Format D Release))
```

| Phase | Window | Entry Criterion | Exit Gate (One-Way Door) |
| :--- | :--- | :--- | :--- |
| **P0: Synthesis** | `W01–W02` (10d) | Signed `CLI v3.1` | **`GATE-01`**: `REQ-01..08` normalized (`UDS-SDP`); `COL-01..03` closed (`DEC-01..03`). |
| **P1: Core Eng** | `W03–W06` (20d) | `GATE-01` pass | **`GATE-02`**: Schematics, Gerbers, CAD, HAL frozen (`UDS-SDP BASELINE`); `PROC-01` parts in house. |
| **P2: EVT & Lab** | `W07–W12` (30d) | `GATE-02` pass | **`GATE-03`**: Thermal (`+65°C`), IP67, HiPot, EMC pre-scan pass; `COL-04` closed; unlocks `$42k` tooling. |
| **P3: DVT & Pilot** | `W13–W18` (30d) | `GATE-03` pass | **`GATE-04`**: 25-unit Pilot Lot `>= 96%` FPY on test jig; `UDS-SDP Format D` Passport signed. |

## 3. Hard Reserve Summary

* **`BUF-01` (Schedule Reserve):** `5 workdays` (`1 week`) staged immediately prior to `GATE-03`.
* **`BUF-02` (Supply Contingency):** `$6,500` spot-buy reserve against transceiver allocation (`MFG-§3.2`).
```

---

### File 3: `02-SPEC-COLLISIONS.md` (`analysis / detailed / draft`)

```markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Multi-Spec Collision & Feasibility Analysis
doc_role: spec-collisions
doc_mode: analysis
granularity: detailed
maturity: draft
version: 0.9.0
target_eau: 1500 units (3-yr)
---

# Multi-Specification Collision Analysis `[ANALYSIS | DETAILED | DRAFT]`

### `COL-01`: Thermal Envelope vs. Sealed IP67 Enclosure (`PHYS` vs. `CLI` vs. `REG`)
* **Status:** RESOLVED (`-> DEC-01`)
* **Colliding Clauses:** `REQ-01` (`CLI-§2.4`: IP67 fanless `160x110x55 mm`), `REQ-02` (`CLI-§1.1`: `+65°C` continuous ambient; LTE modem max `+85°C`), `REG-§6.2` (external touch `< +70°C` or mandatory burn hazard marking).
* **Physics Proof:** Worst-case steady dissipation (`LTE 3.2 W + Iso DC-DC 1.4 W + MCU/RS-485 1.9 W = 6.5 W`). Smooth bare box thermal resistance `R_th ~ 4.8 K/W` yields `Delta_T ~ 31°C -> +96°C` internal air at `+65°C` ambient (exceeds modem rating by `11°C`).
* **Unit Economics (`EAU = 1500`):** Extruded finned lid (`+65%` surface area, `R_th = 2.7 K/W`) + gap pad adds `+$4.20/unit` BOM and `$1,800` lid tooling NRE -> `+$4.20 + ($1,800 / 1500) = +$5.40/unit`.
* **Resolution:** Adopted finned lid + gap pad + laser-etched hot-surface warning (`REG-§6.2`). Allocated to `WP-02`.

### `COL-02`: mTLS Crypto Overhead vs. `10 Hz` Modbus Polling (`SW` vs. `CLI` vs. `MFG`)
* **Status:** RESOLVED (`-> DEC-02`)
* **Colliding Clauses:** `REQ-04` (`CLI-§4.2`: `10 Hz` deterministic RS-485 Modbus RTU across 16 inverters), `REQ-05` (`SW-§3.1`: ECDSA P-256 mTLS 1.3 + dual-bank OTA `SW-§4.0`), `MFG-§2.1` (pre-approved `STM32U575` reel stock; external HSM banned due to `40 wk` lead time).
* **Physics Proof:** Hardware PKA signs ECDSA P-256 in `18 ms` without blocking UART DMA, but single-bank flash erases stall IRQ vectors during OTA writes.
* **Resolution:** Enforce True Read-While-Write (RWW) dual-bank flash split (`WP-03`) and pin RS-485 DMA ring buffers strictly in SRAM2 (`WP-06`).

### `COL-03`: Reinforced Creepage vs. Compact PCB Footprint (`REG` vs. `CLI` vs. `MFG`)
* **Status:** RESOLVED (`-> DEC-03`)
* **Colliding Clauses:** `REQ-03` (`REG-§6.1`: `5.0 mm` reinforced creepage between `48 V` solar sense and logic ground), `MFG-§1.1` (`>= 1.6 mm` routed slot width), `CLI-§2.4` (`140x90 mm` PCB envelope).
* **Resolution:** Verified feasible on 4-layer stack-up via a `6.5 mm` unrouted copper moat across all layers (`WP-04`).

### `COL-04`: Production EMC Shielding vs. Die-Cast Gasket Cost (`REG` vs. `MFG`) `[OPEN — GATES PHASE 3]`
* **Status:** OPEN (Blocks `GATE-03` tooling unlock; does not block `Phase 1–2`)
* **Colliding Clauses:** `REQ-07` (`REG-§7.2`: IEC 61326-1 Class A radiated emissions margin `>= 6 dB`), `MFG-§2.4` (die-cast seam slot attenuation vs. assembly time).
* **Unit Economics (`EAU = 1500`):** `[TBR | ELEC | Pre-scan W11]` — Conductive gasket (`+$3.10/unit`, `$0` NRE = `$3.10/unit`) vs. stamped PCB RF shield can (`+$0.85/unit`, `$4,500` stamping NRE = `$3.85/unit`, breaks even at `EAU > 2,000`).
* **Branches:** `[OPT-A (Conductive Fluorosilicone Gasket) vs OPT-B (Board-Level RF Shield Can) | By: W11 (EVT EMC Pre-scan)]`.
```

---

### File 4: `03-EXECUTION-DAG.md` (`execution / detailed / frozen`)

```markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Execution DAG & Work Packages
doc_role: execution-dag
doc_mode: execution
granularity: detailed
maturity: frozen
version: 1.0.0
scope_lock: Phase 1 (W03-W06) & Phase 2 (W07-W12)
---

# Execution DAG & Work Packages `[EXECUTION | DETAILED | FROZEN]`

## 1. Dependency Topology (20d Phase 1 + 30d Phase 2)

```mermaid
flowchart TD
    G1((GATE-01: Day 0)) -->|INFO-GATE| PROC01[PROC-01: Long-Lead BOM 20d]
    G1 -->|INFO-GATE| WP01[WP-01: Iso Schematic 5d]
    G1 -->|INFO-GATE| WP02[WP-02: Enclosure CAD 8d]
    G1 -->|INFO-GATE| WP03[WP-03: Boot & RWW RTOS 7d]

    WP01 -.->|"RES-CONT(ELEC)"| WP07[WP-07: EVT Bench Jig 2d]
    WP01 -->|HARD-PHYS| WP04[WP-04: 4L PCB & DFM 8d]
    WP02 -->|HARD-PHYS| WP04

    WP04 -->|INFO-GATE| G2((GATE-02: Day 20))
    PROC01 -->|HARD-PHYS| G2
    WP03 -->|HARD-PHYS| WP06[WP-06: Modbus & mTLS FW 10d]

    G2 -->|INFO-GATE| WP05[WP-05: EVT Fab & SMT 15d]
    G2 -->|INFO-GATE| WP06

    WP05 -->|HARD-PHYS| WP08[WP-08: Integrated EVT Lab 6d]
    WP06 -->|HARD-PHYS| WP08
    WP07 -->|HARD-PHYS| WP08

    WP08 -->|HARD-PHYS| BUF01[BUF-01: 5d Reserve]
    BUF01 -->|INFO-GATE| G3((GATE-03: Day 46-50))
```

*(Critical Path: `WP-02 [8d] -> WP-04 [8d] -> GATE-02 [Day 20] -> WP-05 [15d] -> WP-08 [6d] -> BUF-01 [5d] = 42–46 workdays`, fitting cleanly within the 50-workday `W03–W12` window.)*

## 2. Node Definitions

### `PROC-01`: Long-Lead Silicon & Modem Pre-Buy (`ISO1410` + LTE Cat-M1)
* **Status:** NOT_STARTED
* **Allocates:** `REQ-04`, `REQ-05`, `MFG-§3.2`
* **Trigger / Cutoff:** Order at `GATE-01` (`W03 Day 1`) | Cancellation cutoff: `48h` post-PO
* **Lead Time & Risk:** `20d` vendor elapsed (`4h` `ELEC` verification) | Sunk Cost Risk: `$2,400` (`MOQ: 50 units`)
* **Exit Criterion:** 50x transceivers & 25x modems logged in EMS incoming quarantine stock by Day 20.

### `WP-01`: Isolated Power Supply & Sensing Schematic
* **Status:** NOT_STARTED
* **Allocates:** `REQ-03` (`REG-§6.1`), `REQ-08` (`CLI-§2.1` 9–60V DC), `MFG-§2.1`
* **Owner & Capacity:** `ELEC` (`100%` -> `8.0h/d`)
* **Estimate / Actuals:** `32h` effort / `5d` elapsed (`Days 1–5`) | Actual: `--`
* **Predecessors:** `GATE-01` (`INFO-GATE`)
* **Inputs:** Normalized `UDS-SDP REQ-01..08`, approved reel BOM
* **Outputs:** Frozen Altium schematic + worst-case creepage audit *(Feeds `UDS-SDP Block 3`)*
* **Exit Criterion:** Zero ERC errors; 100% active BOM mapped to verified stock `>= 200` units (`PROC-01` excluded).

### `WP-02`: Finned IP67 Enclosure & Thermal Coupling CAD
* **Status:** NOT_STARTED
* **Allocates:** `REQ-01`, `REQ-02`, `COL-01` (`DEC-01`), `MFG-§1.4`
* **Owner & Capacity:** `MECH` (`50%` -> `4.0h/d`)
* **Estimate / Actuals:** `32h` effort / `8d` elapsed (`Days 1–8`; `32 / 4.0 = 8.0d`) | Actual: `--`
* **Predecessors:** `GATE-01` (`INFO-GATE`)
* **Inputs:** LTE modem STEP + `6.5 W` dissipation map
* **Outputs:** Machining STEP files, O-ring gland stack-up, Thermal FEA report *(Feeds `UDS-SDP Block 3 & 4`)*
* **Exit Criterion:** Simulated modem case temp `<= +81°C` at `+65°C` ambient (`>= 4°C` margin).

### `WP-03`: Secure Bootloader & Partitioned RWW RTOS Skeleton
* **Status:** NOT_STARTED
* **Allocates:** `REQ-05`, `REQ-06`, `COL-02` (`DEC-02`)
* **Owner & Capacity:** `FW` (`100%` -> `8.0h/d`)
* **Estimate / Actuals:** `48h` effort / `7d` elapsed (`Days 1–7`) | Actual: `--`
* **Predecessors:** `GATE-01` (`INFO-GATE`)
* **Inputs:** STM32U575 dev kit + internal PKI root key
* **Outputs:** Signed bootloader binary, RWW dual-bank linker map, QEMU/HIL power-loss test log *(Feeds `UDS-SDP Block 5`)*
* **Exit Criterion:** Simulated power-pull mid-OTA triggers deterministic rollback in `< 400 ms` across 50/50 runs.

### `WP-07`: EVT Automated Bench & CANalyzer Verification Jig
* **Status:** NOT_STARTED
* **Allocates:** `REQ-04`, `REQ-07`, `UDS-SDP Block 6`
* **Owner & Capacity:** `ELEC` (`100%` -> `8.0h/d`)
* **Estimate / Actuals:** `16h` effort / `2d` elapsed (`Days 6–7`) | Actual: `--`
* **Predecessors:** `GATE-01` (`INFO-GATE`), `WP-01` (`RES-CONT(ELEC)` — utilizes Days 6–7 while `WP-02` finishes)
* **Inputs:** `UDS-SDP Block 6` test protocol thresholds + CAN payload contract
* **Outputs:** Wired test harness + Python/CANalyzer automated test runner
* **Exit Criterion:** Synthetic `80%` CAN bus load simulation & automated relay fault-injection pass loop-back dry run.

### `WP-04`: 4-Layer PCB Layout, Isolation Moat & DFM Sign-Off
* **Status:** NOT_STARTED
* **Allocates:** `REQ-03`, `COL-03` (`DEC-03`), `MFG-§1.1`
* **Owner & Capacity:** `ELEC` (`100%` -> `8.0h/d`)
* **Estimate / Actuals:** `40h` effort / `8d` elapsed (`Days 9–16`, incl. 3d EMS DFM review) | Actual: `--`
* **Predecessors:** `WP-01` (`HARD-PHYS`), `WP-02` (`HARD-PHYS` — board outline/DXF)
* **Inputs:** Netlist (`WP-01`), DXF mounting/thermal pad envelope (`WP-02`)
* **Outputs:** Gerber RS-274X, IPC-2581, Pick-and-Place CSV, signed EMS DFM report *(Feeds `UDS-SDP Block 5`)*
* **Exit Criterion:** Zero DRC errors; `6.5 mm` 4-layer moat verified; EMS DFM sign-off with zero critical waivers.

### `WP-05`: EVT PCB Fabrication, Enclosure Machining & 10-Unit SMT
* **Status:** NOT_STARTED
* **Allocates:** `MFG-§4.0` (IPC-A-610 Class 2), `REQ-01`
* **Owner & Capacity:** `ELEC` (`100%` oversight)
* **Estimate / Actuals:** `8h` internal / `15d` vendor elapsed (`Days 21–35`) | Actual: `--`
* **Predecessors:** `GATE-02` (`INFO-GATE`), `PROC-01` (`HARD-PHYS`)
* **Inputs:** Frozen `GATE-02` fab pack + consigned `PROC-01` silicon
* **Outputs:** 10 serialized EVT assemblies + X-ray BGA + AOI logs *(Feeds `UDS-SDP REALIZED` lot record)*
* **Exit Criterion:** Minimum 8/10 units pass AOI/X-ray inspection and bench power-rail smoke test.

### `WP-06`: Modbus RTU DMA Engine & mTLS Telemetry Firmware
* **Status:** NOT_STARTED
* **Allocates:** `REQ-04`, `REQ-05`, `COL-02` (`DEC-02`)
* **Owner & Capacity:** `FW` (`100%` -> `8.0h/d`)
* **Estimate / Actuals:** `64h` effort / `10d` elapsed (`Days 21–30`) | Actual: `--`
* **Predecessors:** `WP-03` (`HARD-PHYS`), `GATE-02` (`INFO-GATE` — frozen pinout/HAL)
* **Inputs:** Frozen pinout netlist + `WP-03` bootloader
* **Outputs:** Tagged candidate `rc-evt-01` + logic-analyzer capture *(Feeds `UDS-SDP Block 4 & 5`)*
* **Exit Criterion:** Zero dropped `10 Hz` Modbus frames over `24h` bench soak during concurrent TLS 1.3 handshake + OTA write.

### `WP-08`: Integrated EVT Functional, Thermal, IP67 & Pre-Scan Lab
* **Status:** NOT_STARTED
* **Allocates:** `REQ-01..REQ-08` (Full `UDS-SDP Block 6` Verification Matrix)
* **Owner & Capacity:** `ELEC` (`24h`) + `FW` (`12h`) (`100%`)
* **Estimate / Actuals:** `36h` effort / `6d` elapsed (`Days 36–41`) | Actual: `--`
* **Predecessors:** `WP-05` (`HARD-PHYS`), `WP-06` (`HARD-PHYS`), `WP-07` (`HARD-PHYS`)
* **Inputs:** 8+ EVT units (`WP-05`), `rc-evt-01` firmware (`WP-06`), verified jig (`WP-07`)
* **Outputs:** Measured EVT Test Report *(Populates `UDS-SDP Lot 01` empirical results + resolves `COL-04`)*
* **Exit Criterion:** Pass `1.5 kV` HiPot, `30 min @ 1 m` IP67 dunk, `8h @ +65°C` soak (`LTE >= 99.5%`), and EMC pre-scan baseline.
```

---

### File 5: `04-RISK-BUFFERS.md` (`hybrid / detailed / frozen`) & `99-DECISION-LEDGER.md`

```markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Risk & Buffer Burn Ledger
doc_role: risk-buffers
doc_mode: hybrid
granularity: detailed
maturity: frozen
version: 1.0.0
---

# Risk & Buffer Ledger `[HYBRID | DETAILED | FROZEN]`

## 1. Active Buffer Ledger `[EXECUTION]`

| Buffer ID | Protected Gate | Initial Reserve | Consumed | Remaining | Escalation Trigger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`BUF-01`** | `GATE-03` (Schedule) | `5 workdays` | `0d` | `5d` (`100%`) | `>= 50%` burn (`>= 2.5d` slip): cut non-critical lab deltas; `100%` burn: spawn `.r2` respin + re-baseline |
| **`BUF-02`** | `PROC-01 / Phase 2` (Cost) | `$6,500` | `$0` | `$6,500` (`100%`) | Single spot-buy `> $2,500` requires PM + `ELEC` co-sign in `99-DECISION-LEDGER.md` |

## 2. Gate Failure & Re-spin Protocol `[ANALYSIS]`

If `WP-08` fails thermal soak or EMC pre-scan:
1. Freeze `WP-08` as `FAILED_GATE` and log empirical delta in `99-DECISION-LEDGER.md`.
2. Draw down `BUF-01` / `BUF-02` and append `WP-04.r2` (copper spin) -> `WP-05.r2` (quick-turn 5-day fab) -> `WP-08.r2` ahead of `GATE-03`.
```

```markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Unified Decision & Deviation Ledger
doc_role: decision-ledger
doc_mode: analysis
granularity: detailed
maturity: frozen
version: 1.0.0
---

# Unified Decision & Deviation Ledger `[APPEND-ONLY]`

### `DEC-01` (`2026-04-03`) — Adopt Finned Lid + Gap Pad for `COL-01` `[BOTH]`
* **Trigger:** `COL-01` thermal failure (`+96°C` internal air vs. `+85°C` modem limit).
* **Decision & Justification:** Selected extruded finned aluminum lid + gap pad (`+$5.40/unit` amortized over `1500 EAU`) + etched hot-surface warning (`REG-§6.2`) over client burst derating (`OPT-B`), preserving full `10 Hz` telemetry SLA.
* **Baseline Impact:** Locks `WP-02` CAD geometry and updates `UDS-SDP REQ-01 / DEV-01`.
* **Authority:** Systems Lead + Client ECN-04 (`Ref: HELIOS-MSG-20260403`).

### `DEC-02` (`2026-04-04`) — RWW Dual-Bank Flash + SRAM2 Lock for `COL-02` `[BOTH]`
* **Trigger:** `COL-02` flash stall risk during concurrent OTA and `10 Hz` Modbus RTU.
* **Decision & Justification:** Rejected external HSM (`40 wk` lead time); enforced `STM32U575` True RWW dual-bank split (`WP-03`) and SRAM2 DMA ring-buffer lock (`WP-06`).
* **Baseline Impact:** Locks `WP-03` and `WP-06`; feeds `UDS-SDP Block 3 & Block 5`.
* **Authority:** Firmware Lead + Systems Lead.

### `DEC-03` (`2026-04-04`) — `6.5 mm` 4-Layer Isolation Moat for `COL-03` `[PRODUCT]`
* **Trigger:** `REG-§6.1` `5.0 mm` creepage requirement inside compact `140x90 mm` PCB.
* **Decision & Justification:** Dedicated `6.5 mm` unrouted slot/moat across all 4 layers (exceeds `1.6 mm` `MFG` minimum mill width and `5.0 mm` `REG` floor).
* **Baseline Impact:** Locks `WP-04` layout constraint; feeds `UDS-SDP TOL-02`.
* **Authority:** Lead Electrical Eng.
```