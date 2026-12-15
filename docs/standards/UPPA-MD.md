# Unified Project Planning Architecture (UPPA-MD)

**Format:** Modular Plain-Text Markdown (`.md`)  
**Purpose:** An independent, domain-agnostic project planning framework designed to synthesize multiple heterogeneous specifications into executable reality, governed by explicit **compositional modification statuses** and strictly insulated from managerial clichés.

---

## 1. Epistemic Foundation & Immunity from Clichés

Conventional project planning fails for two structural reasons: **premature precision** (forcing speculative guesses into rigid Gantt dates to satisfy organizational theater) and **single-track blindness** (treating a project as a flat list of tasks while ignoring collisions between competing technical, regulatory, and resource specifications).

This framework operates on four hard invariants:

1. **Tool Independence:** A project plan must survive without Jira, MS Project, Notion, or proprietary databases. Everything lives in plain-text Markdown, versioned in Git, verifiable by human inspection or simple parsers.
2. **Separation of State from Form:** A rough sketch and an execution baseline should not look identical. Every file and section declares its exact epistemic weight via **Modification Statuses**.
3. **Physics Over Ritual:** Planning tracks *dependency topology*, *effort vs. elapsed duration*, *irreversible commitments (one-way doors)*, and *bottleneck geometry*—never "ceremonies," "velocity theater," or qualitative optimism.
4. **Multi-Specification Synthesis:** Real projects rarely obey a single document. The plan serves as the algebraic bridge reconciling client demands, engineering limits, statutory rules, and logistical constraints into unified Work Packages.

### 1.1. The Anti-Cliché Lexicon (Editorial Hygiene)

To maintain analytical clarity, authors exclude hollow managerial vernacular and substitute structurally exact terms:

| Prohibited Cliché / Filler | Structural Defect | Exact UPPA-MD Replacement |
| :--- | :--- | :--- |
| *"Stakeholder alignment / buy-in"* | Obscures decision rights and accountability. | **Sign-off Gate / Binding Precedence Rule** |
| *"Synergistic / cross-functional leverage"* | Empty adjective concealing missing interface definitions. | **Interface Handoff Contract (`IHC`)** |
| *"Sprint / Agile cadence / Velocity"* | Conflates arbitrary calendar slices with physical dependencies. | **Dependency DAG / Verification Interval / Lead Time** |
| *"Low-hanging fruit / Quick win"* | Encourages out-of-sequence optimization that breaks architecture. | **Early Risk-Retirement Probe / Unblocked Leaf Node** |
| *"Best-effort / ASAP / Flexible timeline"* | Unverifiable commitment; guarantees silent failure. | **Three-Point Bound (`[O / N / P]`) / Hard Horizon Limit** |
| *"Deliverables empowerment / Holistic roadmap"* | Narrative noise without inputs, outputs, or exit criteria. | **Work Package (`WP-XX`) with Entry/Exit Thresholds** |

---

## 2. The Compositional Modification Status System

Rather than forcing a document into a single rigid "Draft vs. Final" binary, UPPA-MD treats project maturity and cognitive focus as **four combinable modification statuses**. A document (or an isolated section inside a document) declares one or more flags to state unambiguously *how the reader must treat its contents*.

### 2.1. The Four Atomic Modification Modes

| Status Tag | Epistemic Role | Permitted Content | Strictly Prohibited |
| :--- | :--- | :--- | :--- |
| **`analytics`** | **Deconstruction & Reality Testing.** Interrogates specs, models feasibility, exposes trade-offs, maps risks and collisions. | Root-cause trees, spec collision matrices, sensitivity analysis, make-vs-buy math, constraint proofs. | Arbitrary scheduling, unsubstantiated optimism, pretending contradictions do not exist. |
| **`general-outlines`** | **Macroscopic Topology.** Establishes system borders, phase silhouettes, coarse resource ceilings, and irreversible gates. | Phase sequence, major inflection milestones, Order-of-Magnitude (ROM) envelopes, scope exclusions. | Micro-task lists, daily assignments, component-level parameters, implementation details. |
| **`pure-project`** | **Execution Machinery.** Concrete conversion of resolved specs into actionable Work Packages, dependencies, budgets, and gates. | Work Packages (`WP`), DAG edges, critical path durations, exact input/output contracts, resource assignments. | Discursive essays, speculative philosophy, rhetorical rationale, unresolved theoretical debates. |
| **`draft`** | **Explicit Mutability / Unratified.** Marks tentative hypotheses, uncommitted schedules, and active synthesis in flight. | Open option branches (`[OPTION A vs B]`), explicit placeholders (`[TBD]`), wide uncertainty ranges. | Presenting numbers as binding contractual commitments; hidden assumptions. |

### 2.2. Combinatorial Mechanics & Permitted Profiles

Combining tags produces precise functional artifacts. Every `.md` file declares its active combination in YAML frontmatter (e.g., `modifications: [pure-project, general-outlines]`).

| Combined Profile | Formal Tag Combination | Functional Archetype & Practical Role |
| :--- | :--- | :--- |
| **Raw Scratchpad** *(Purely a Draft)* | `[draft]` | Unstructured early-stage notes, raw brain-dumps, chaotic spec fragments prior to classification. Zero authority. |
| **Analytical Reconnaissance** | `[analytics]` *(or `[analytics, draft]`)* | Pure pre-planning feasibility audit. Exposes spec flaws, physics bottlenecks, and hidden costs before any execution plan is drawn. |
| **Macro Execution Blueprint** *(Pure Project — General Outlines)* | `[pure-project, general-outlines]` | **High-altitude command document.** Pure actionable phases, hard go/no-go gates, and coarse resource envelopes stripped of micro-tasks and analytical essays. Ideal for executive commitment or multi-month steering. |
| **Tentative Execution Sketch** *(Pure Project — Draft)* | `[pure-project, draft]` | **Provisional execution blueprint.** Concrete tasks, sequences, and assignments structured cleanly as a project machine, *but explicitly unfrozen* pending missing quotes, spec clarifications, or prototype data. |
| **Active Synthesis Workspace** *(Analytics — Pure Project, Draft)* | `[analytics, pure-project, draft]` | **The Architect's Workbench.** Simultaneously resolves multi-spec conflicts (`analytics`), builds concrete work breakdown structures (`pure-project`), and leaves uncertain branches open (`draft`). |
| **Analytical Macro-Contour** | `[analytics, general-outlines]` | Strategic feasibility landscape: maps how overarching spec constraints dictate the coarse shape, cost floor, and timeline risks of the whole enterprise. |
| **Hardened Execution Baseline** *(Pure Project)* | `[pure-project]` | **Authoritative operational order.** Zero `[TBD]` placeholders, zero open options, zero analytical filler. Every WP has locked specs, hard exit criteria, and bound dependencies. |
| **Justified Baseline** | `[analytics, pure-project]` | Full authoritative plan paired with permanent analytical proofs explaining *why* dependencies, buffers, and trade-offs were locked in their exact configuration. |

### 2.3. Validation & Transition Rules (State Hygiene)

1. **The `draft` Exclusion Invariant:** Whenever `draft` is removed from a file's tags, **zero** `[TBD]`, `[TBR]`, or unresolved `[OPTION A / B]` tokens may remain in that file. Removing `draft` is an irreversible validation gate.
2. **The `general-outlines` Ceiling:** A file tagged `general-outlines` must never exceed three levels of hierarchy (`Phase -> Stage -> Gate`). Sub-tasks belong in lower-level `[pure-project]` files.
3. **Granular Section Overrides:** A multi-section `.md` file inherits its YAML `modifications` header by default, but individual headings may override locally when work advances asymmetrically (e.g., `## 4. Enclosure Fabrication [PURE-PROJECT]` vs. `## 5. Cloud Provisioning [ANALYTICS | DRAFT]`).

---

## 3. Multi-Specification Combination Architecture

Complex projects fail at the seams where different specifications contradict each other. A unified planning document cannot treat specifications passively; it must **merge, rank, collide, and allocate** them.

### 3.1. Specification Typology & Precedence Hierarchy

When combining multiple specifications (e.g., Client Functional Spec + Engineering Hardware Spec + Regulatory Standard + Internal Supply-Chain Spec), the plan declares a strict **Lexicographical Precedence Order**. When two specs conflict, higher tiers automatically override lower tiers unless a formal waiver is logged:

1. **Tier 1 — Physical & Thermodynamic Laws** *(Non-negotiable reality: structural yield, thermal dissipation, Shannon limits, chemical compatibility).*
2. **Tier 2 — Statutory & Safety Mandates** *(Electrical codes, EMC, pressure vessel directives, data privacy laws).*
3. **Tier 3 — Client Core Functional & Interface Specifications** *(Primary performance targets, mating geometries, external API contracts).*
4. **Tier 4 — Operational & Supply-Chain Realities** *(Internal tooling limits, component lead times, maintainability envelopes).*
5. **Tier 5 — Aesthetic, Cost-Optimization & Preference Guidelines** *(Finish preferences, secondary conveniences, non-critical weight targets).*

### 3.2. The Synthesis Pipeline

```text
  [Spec A: Client TS] ──┐
  [Spec B: Regulatory] ─┼──► (1. Normalize & Tag) ──► (2. Collision Matrix) ──► (3. Allocation to WP)
  [Spec C: Supply/Mfg] ─┘          [analytics]            [analytics, draft]         [pure-project]
```

1. **Ingestion Registry:** Every external or internal specification receives a short prefix token (e.g., `CLI-§`, `REG-§`, `MFG-§`, `SW-§`) and a SHA/revision lock.
2. **Collision Detection (`[analytics]`):** Any intersection where satisfying `CLI-§X` violates or stresses `REG-§Y` or `MFG-§Z` is isolated as an explicit **Spec Collision (`COL-XX`)**—never buried inside task estimates.
3. **Allocation (`[pure-project]`):** Every Work Package (`WP`) explicitly lists the exact composite cluster of spec clauses it satisfies (`Resolves: CLI-§2.1 + REG-§4.3 + MFG-§1.2`). A Work Package without spec ancestry is **unjustified scope creep** and is purged.

---

## 4. Core Planning Mechanics

### 4.1. Time, Effort, and Uncertainty Physics

UPPA-MD rejects single-number guesswork for uncertain activities:

* **Effort vs. Duration vs. Blocking Latency:** Record all three separately where relevant. Example: *PCB Fabrication* = `4h` engineering effort, `12 days` elapsed vendor duration, `0` internal concurrency blocking if parallelized.
* **Asymmetric Uncertainty Bounds (for `draft` / `analytics`):** Use `[Optimistic / Nominal / Pessimistic]` notation (e.g., `10d / 14d / 28d`). Engineering tasks obey right-skewed distributions (things rarely finish 50% early, but routinely double when specs collide).
* **Concentrated Critical Buffers:** Never pad every individual task with hidden 30% safety margins (which destroys schedule visibility via Student Syndrome and Parkinson's Law). Keep task durations at aggressive nominal medians (`50%` confidence) and place **explicit, metered Schedule Buffers** directly before Irreversible Decision Gates and final handover.

### 4.2. Dependency Topology & Irreversibility

Dependencies are typed explicitly to prevent false linear waterfalls:

* **`HARD-PHYS`:** Cannot physically begin until predecessor finishes (e.g., *Cannot pot PCB prior to bench flashing*).
* **`INFO-GATE`:** Blocked until an analytical question or external client approval closes (e.g., *Cannot order injection mold prior to Thermal Collision resolution*).
* **`RES-CONT`:** Logically independent, but constrained by shared scarce equipment/personnel.
* **One-Way Doors (`[IRREVERSIBLE]`):** Capital tooling, non-refundable vendor NRE, concrete pours, public API freezes, and safety certification submissions are explicitly flagged. Planning optimizes **learning speed prior to One-Way Doors**, not premature coding/cutting.

---

## 5. Independent `.md` Repository Architecture

Depending on scale, a project plan uses either a **Single-File Unified Plan** (for projects under ~3 months / single team) or a **Modular Planning Repository**:

```text
PLAN-HELIOS-EDGE/
├── 00-PROJECT-CONTROL.md         # Master Index, Spec Registry, Precedence & Mode Matrix
├── 01-MACRO-BLUEPRINT.md         # [pure-project, general-outlines] Phases, Gates, Envelopes
├── 02-SPEC-COLLISIONS.md         # [analytics, draft] Multi-Spec Synthesis & Conflict Proofs
├── 03-EXECUTION-DAG.md           # [pure-project] Hardened Work Packages, DAG, Resource Math
├── 04-RISK-BUFFERS.md            # [analytics, pure-project] Failure Modes & Buffer Ledger
└── 99-DECISION-LEDGER.md         # Append-only log of resolved collisions & baseline shifts
```

### 5.1. Standard Metadata Header & Semantic Tokens

Every planning file opens with minimal, parseable YAML:

```yaml
---
plan_id: PLAN-2026-HELIOS
doc_role: spec-synthesis
modifications: [analytics, draft]     # Permitted: analytics, general-outlines, pure-project, draft
version: 0.4.2
inherited_specs:
  - CLI-TS-402 (Rev C)
  - REG-IEC-61010-1
  - MFG-CAP-2026
  - SW-SEC-09
last_reviewed: 2026-04-02
---
```

Inline tokens permitted across all files:
* `[COL-XX]` — Unresolved or resolved collision between multiple specifications.
* `[GATE-XX]` — Mandatory verification checkpoint or irreversible decision boundary.
* `[OPTION A | OPTION B]` — Mutually exclusive branching path (only valid when `draft` is present).
* `[TBD | Owner | Deadline]` — Missing input blocking closure (only valid when `draft` is present).

---

## 6. Reference Implementation: Live Multi-File Planning Pack

The following four `.md` documents form a cohesive, realistic planning dossier for **Project HELIOS-EDGE** (an industrial solar-inverter telemetry & control gateway). They demonstrate **four distinct combinations of modification statuses** operating simultaneously across **four combined specifications** (`CLI`, `REG`, `MFG`, `SW`).

### Document 1: `00-PROJECT-CONTROL.md`
*Demonstrates:* **`[analytics, pure-project, draft]`** — *Active Synthesis Workspace coordinating combined specifications and tracking module maturity.*

````markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE Industrial Telemetry Gateway — Master Planning Control
doc_role: master-index
modifications: [analytics, pure-project, draft]
version: 0.8.0
precedence_order: [PHYS, REG, CLI, MFG, SW]
---

# Project HELIOS-EDGE: Master Planning Control `[ANALYTICS | PURE-PROJECT | DRAFT]`

## 1. Combined Specification Registry

This project exists at the intersection of **four independent governing specifications**. No single specification holds unilateral authority; collisions are adjudicated strictly by the Precedence Order (`PHYS > REG > CLI > MFG > SW`).

| Prefix | Specification Title | Origin / Authority | Rev / Lock | Primary Domain Impact |
| :--- | :--- | :--- | :--- | :--- |
| **`CLI`** | Field Telemetry & Edge Control TS | Helios Solar Corp (Client) | `v3.1` | Functional I/O, Modbus polling rate, IP67 housing |
| **`REG`** | Safety & Industrial EMC Standard | IEC 61010-1 / IEC 61326-1 | `Ed 3.0` | Creepage/clearance, galvanic isolation, thermal limits |
| **`MFG`** | Contract Assembly & Supply Constraints | Internal EMS Facility Spec | `2026-Q1` | Min trace/space ($0.125\text{ mm}$), lead times, SMT panel limits |
| **`SW`** | Cryptographic & OTA Baseline | Internal Embedded Security | `v2.4` | Secure Boot, TLS 1.3 mTLS, dual-bank flash rollback |

---

## 2. Sub-Document Modification Topology

Different planning planes intentionally carry distinct epistemic weights while the system moves toward Baseline Freeze (`GATE-02`):

| File | Active Modification Tags | Current Purpose & Validity | Blocking Items to Freeze |
| :--- | :--- | :--- | :--- |
| `01-MACRO-BLUEPRINT.md` | `[pure-project, general-outlines]` | Ratified phase architecture, funding tranches, major gates. | *Frozen (v1.0 Baseline)* |
| `02-SPEC-COLLISIONS.md` | `[analytics, draft]` | Active reconciliation of thermal, EMC, and polling conflicts. | `COL-01` (Thermal vs. IP67) |
| `03-EXECUTION-DAG.md` | `[pure-project]` | Hardened execution machine for Phase 1 & Phase 2 WPs. | *Ready for Phase 1; Phase 3 gated* |

---

## 3. Macro Resource & Horizon Envelope `[DRAFT]`

* **Total Horizon Envelope:** `18 weeks` nominal (`[16w / 18w / 24w]` asymmetric bound).
* **Irreversible Capital Threshold:** `$42,000` NRE (CNC die-cast insert modification + EMC pre-compliance chamber booking).
* **Critical Bottleneck Resource:** Senior RF/Thermal Hardware Engineer (shared 40% allocation with legacy line until `W05`—modeled as `RES-CONT` edge in `03-EXECUTION-DAG.md`).
````

---

### Document 2: `01-MACRO-BLUEPRINT.md`
*Demonstrates:* **`[pure-project, general-outlines]`** — *Macro Execution Blueprint: pure operational phases, hard gates, and coarse boundaries without micro-tasks or analytical prose.*

````markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Macro Execution Blueprint
doc_role: macro-outlines
modifications: [pure-project, general-outlines]
version: 1.0.0
---

# Macro Execution Blueprint `[PURE-PROJECT | GENERAL-OUTLINES]`

## 1. System Boundary & Scope Invariants

* **Scope In:** Electronics (Main + Isolated RS-485 Daughterboard), Die-Cast/Machined Enclosure, Bootloader + RTOS Telemetry Application, Regulatory Pre-Scan Pack, Production Test Jig.
* **Scope Out:** Cloud ingestion broker, field installation harnesses, cellular carrier SIM provisioning contracts.

---

## 2. Phase Sequence & Irreversible Decision Gates

```mermaid
flowchart LR
    P0[Phase 0: Spec Synthesis] -->|GATE-01: Collisions Resolved| P1[Phase 1: Core Engineering]
    P1 -->|GATE-02: EVT Frozen| P2[Phase 2: Physical Prototyping]
    P2 -->|GATE-03: Lab & EMC Pass| P3[Phase 3: Tooling & Pilot]
    P3 -->|GATE-04: Handover| DONE((Production Release))
```

| Phase | Horizon Window | Entry Criterion | Exit Gate (One-Way Door) | Combined Spec Coverage |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0: Spec Synthesis** | `W01 – W02` | Receipt of signed `CLI v3.1` | **`GATE-01`**: All `COL-XX` closed; precedence waivers signed. | `CLI + REG + MFG + SW` |
| **Phase 1: Core Architecture** | `W03 – W07` | `GATE-01` passed | **`GATE-02`**: Schematics, mechanical CAD, and HAL interface frozen for EVT build. | `CLI + REG + SW` |
| **Phase 2: EVT & Verification** | `W08 – W13` | `GATE-02` passed + long-lead BOM ordered | **`GATE-03`**: Thermal soak ($+65^\circ\text{C}$), IP67 dunk, and IEC 61326 EMC pre-scan passed. | `REG + MFG + CLI` |
| **Phase 3: DVT & Production** | `W14 – W18` | `GATE-03` passed *(Capital Tooling Unlock)* | **`GATE-04`**: 25-unit Pilot Lot yields $\ge 96\%$ first-pass on Automated Test Jig. | `MFG + CLI + SW` |

---

## 3. Hard Project Buffers (Non-Allocated Reserves)

1. **Pre-Tooling Verification Buffer (`BUF-01`):** `1.5 weeks` placed immediately prior to `GATE-03` to absorb PCB spin or EMC shielding rework without slipping Phase 3 tooling slots.
2. **Component Lead-Time Contingency (`BUF-02`):** `$6,500` broker spot-buy reserve held against TI isolated transceiver (`ISO1410`) allocation volatility (`MFG-§3.2`).
````

---

### Document 3: `02-SPEC-COLLISIONS.md`
*Demonstrates:* **`[analytics, draft]`** — *Pure analytical workspace exposing multi-specification contradictions and open trade-off branches prior to baseline lock.*

````markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Multi-Specification Collision & Feasibility Analysis
doc_role: analytical-synthesis
modifications: [analytics, draft]
version: 0.6.1
---

# Multi-Specification Collision Analysis `[ANALYTICS | DRAFT]`

## 1. Detected Inter-Specification Collisions

### `COL-01`: Thermal Envelope vs. Sealed Ingress & Passive Cooling (`PHYS` vs. `CLI` vs. `REG`)
* **Colliding Clauses:**
  * `CLI-§2.4`: Enclosure must be sealed **IP67** without forced-air fans; external size capped at $160 \times 110 \times 55\text{ mm}$.
  * `CLI-§1.1`: Must operate continuously in **$+65^\circ\text{C}$** direct solar ambient (max internal skin temp $+85^\circ\text{C}$ for LTE modem stability).
  * `REG-§6.2`: Plastic/external touch surfaces $< +70^\circ\text{C}$ if accessible without tool, or mandatory warning label.
* **Analytical Physics Check:**
  * Worst-case power dissipation ($P_{\text{diss}}$): LTE Cat-M1 transmit bursts ($3.2\text{ W}$ avg) + Isolated DC-DC losses ($1.4\text{ W}$) + Cortex-M33 & RS-485 ($1.9\text{ W}$) = **$6.5\text{ W}$ continuous** inside $0.97\text{ L}$ sealed air volume.
  * Simplified convective thermal resistance of smooth $160 \times 110 \times 55\text{ mm}$ bare aluminum box $\approx 4.8\text{ K/W} \implies \Delta T \approx 31^\circ\text{C}$. At $65^\circ\text{C}$ ambient, internal air reaches **$96^\circ\text{C}$**, violating LTE modem rating ($+85^\circ\text{C}$) by **$11^\circ\text{C}$**.
* **Resolution Branches `[OPEN]`:**
  * **`[OPTION A]` (Hardware Re-architecture):** Extruded finned aluminum lid (surface area $+65\%$, reduces $R_{\text{th}}$ to $2.7\text{ K/W}$) + thermal gap-pad coupling modem RF shield directly to lid. Adds `$4.20/unit` BOM, `$1,800` tooling, retains exact outer envelope.
  * **`[OPTION B]` (Client Spec Waiver):** Request `CLI-§1.1` derating of LTE burst duty cycle above $+55^\circ\text{C}$ ambient (store-and-forward mode).
* **Recommended Path:** Execute **`OPTION A`** unless Client signs `OPTION B` by `2026-04-10` `[TBD | Lead Thermal Eng | 2026-04-10]`.

---

### `COL-02`: Cryptographic Overhead vs. Polling Latency (`SW` vs. `CLI` vs. `MFG`)
* **Colliding Clauses:**
  * `CLI-§4.2`: Poll 16 downstream inverters over RS-485 Modbus RTU at $10\text{ Hz}$ deterministic frame rate while streaming real-time alarms.
  * `SW-§3.1`: All upstream TLS 1.3 sessions must use ECDSA P-256 hardware-backed mTLS; full packet verification on flash writes.
  * `MFG-§2.1`: Base BOM requires STM32U5 or nRF9160 class MCU (pre-approved reel stock); external HSM chip prohibited due to $40\text{ wk}$ lead time.
* **Analytical Verification:**
  * STM32U575 PKA (Public Key Accelerator) completes ECDSA P-256 sign in $18\text{ ms}$ without starving DMA-driven UART/RS-485 interrupts. However, flash erase cycles during dual-bank OTA (`SW-§4.0`) stall single-bank execution if interrupts reside in Bank 1.
* **Resolved Architectural Mandate (Pending Review):** Enforce **Dual-Bank True RWW (Read-While-Write)** flash partitioning (`WP-05`), locking RS-485 DMA buffers strictly in SRAM2 and restricting OTA writes to Bank 2 at priority below Modbus IRQ.

---

### `COL-03`: Creepage Distance vs. Compact PCB Footprint (`REG` vs. `CLI` vs. `MFG`)
* **Colliding Clauses:** `REG` requires $5.0\text{ mm}$ reinforced isolation creepage between field 48V solar sense lines and logic ground (Pollution Degree 2, Overvoltage Cat II); `MFG` restricts milled PCB slots to $\ge 1.6\text{ mm}$ width.
* **Resolution:** Confirmed feasible within $140 \times 90\text{ mm}$ 4-layer board by dedicating a $6.5\text{ mm}$ unrouted isolation moat across all 4 copper layers (`WP-02`).
````

---

### Document 4: `03-EXECUTION-DAG.md`
*Demonstrates:* **`[pure-project]`** — *Hardened Execution Machinery. Zero draft speculation, zero analytical essays—strict Work Packages, spec allocations, dependency edges, and objective exit criteria.*

````markdown
---
plan_id: PLAN-2026-HELIOS
title: HELIOS-EDGE — Work Package Matrix & Execution DAG
doc_role: execution-dag
modifications: [pure-project]
version: 1.0.0
scope_lock: Phase 1 & Phase 2 Core Execution
---

# Execution DAG & Work Packages `[PURE-PROJECT]`

## 1. Dependency Topology (Phase 1 -> Phase 2)

```mermaid
flowchart TD
    G1((GATE-01)) -->|INFO-GATE| WP01[WP-01: Power & Iso Schematic]
    G1 -->|INFO-GATE| WP02[WP-02: Enclosure & Thermal CAD]
    G1 -->|INFO-GATE| WP03[WP-03: RTOS & Dual-Bank Boot]
    
    WP01 -->|HARD-PHYS| WP04[WP-04: 4-Layer PCB Layout]
    WP02 -->|HARD-PHYS| WP04
    
    WP04 -->|HARD-PHYS| WP05[WP-05: EVT Fab & SMT]
    WP03 -->|HARD-PHYS| WP06[WP-06: Modbus & TLS Firmware]
    
    WP05 -->|HARD-PHYS| WP07[WP-07: EVT Bench & Thermal Soak]
    WP06 -->|HARD-PHYS| WP07
    
    WP07 -->|INFO-GATE| G2((GATE-02: EVT Sign-off))
```

---

## 2. Work Package Definitions

### `WP-01`: Isolated Power Supply & Sensing Schematic
* **Allocated Specs:** `REG-§6.1` (Creepage/Isolation), `CLI-§2.1` (9–60V DC wide input), `MFG-§2.1` (Approved BOM).
* **Effort / Duration:** `32h` effort / `5 days` elapsed.
* **Owner:** Lead Electrical Eng.
* **Inputs:** Signed `GATE-01` resolution; long-lead BOM pre-screen list.
* **Outputs:** Frozen Altium Schematic PDF + Verified Netlist + Worst-Case Voltage/Creepage Audit Table.
* **Exit Criterion:** Zero ERC errors; 100% parts mapped to verified supplier stock $\ge 200$ units (`MFG-§3.2`).

### `WP-02`: Die-Cast/Finned Enclosure & Thermal Coupling CAD
* **Allocated Specs:** `CLI-§2.4` (IP67, $160 \times 110 \times 55\text{ mm}$), `COL-01` Resolution (`Option A` finned top cover), `MFG-§1.4` (Draft angles $\ge 2^\circ$).
* **Effort / Duration:** `40h` effort / `7 days` elapsed (concurrent with `WP-01`).
* **Owner:** Mechanical Design Eng.
* **Inputs:** LTE Modem 3D STEP + heat dissipation map ($6.5\text{ W}$ steady state).
* **Outputs:** Manufacturing STEP files + O-ring gland compression tolerance stack-up + Thermal FEA report.
* **Exit Criterion:** Simulated internal modem case temp $\le +81^\circ\text{C}$ at $+65^\circ\text{C}$ ambient ($\ge 4^\circ\text{C}$ margin).

### `WP-03`: Secure Bootloader & Partitioned RTOS Skeleton
* **Allocated Specs:** `SW-§3.1` (ECDSA P-256 Boot), `SW-§4.0` (Dual-Bank OTA), `COL-02` Mitigation.
* **Effort / Duration:** `48h` effort / `10 days` elapsed.
* **Owner:** Senior Embedded Software Eng.
* **Inputs:** STM32U5 Reference Dev Board + Internal PKI root public key.
* **Outputs:** Signed bootloader binary (`v1.0.0`), linker scripts locking Bank 1/2 split, automated QEMU/HIL flash-fail unit suite.
* **Exit Criterion:** Simulated power-pull mid-OTA triggers deterministic rollback to valid image in $< 400\text{ ms}$ across 50/50 trials.

### `WP-04`: 4-Layer PCB Layout & DFM Verification
* **Allocated Specs:** `MFG-§1.1` ($0.125\text{ mm}$ min trace), `REG-§6.2` ($6.5\text{ mm}$ moat), `CLI-§2.4` (Board outline).
* **Predecessor:** `WP-01` (`HARD-PHYS`), `WP-02` (`HARD-PHYS` — mechanical DXF mounting holes).
* **Effort / Duration:** `40h` effort / `6 days` elapsed *(Critical Path)*.
* **Outputs:** Gerber RS-274X, IPC-2581, Pick-and-Place CSV, DFM clearance report from EMS (`MFG`).
* **Exit Criterion:** 100% DRC pass; EMS DFM sign-off with zero critical spacing exceptions.

### `WP-05`: EVT PCB Fabrication & 10-Unit SMT Assembly
* **Allocated Specs:** `MFG-§4.0` (IPC-A-610 Class 2 workmanship).
* **Predecessor:** `WP-04` (`HARD-PHYS`).
* **Effort / Duration:** `6h` internal engineering / `15 days` external vendor elapsed *(Critical Path)*.
* **Outputs:** 10 serialized EVT PCA units + X-ray BGA inspection logs + AOI defect log.
* **Exit Criterion:** Minimum 8/10 boards pass visual/X-ray inspection and power-rail smoke test without shorts.

### `WP-06`: Modbus RTU DMA Engine & mTLS Telemetry Pipeline
* **Allocated Specs:** `CLI-§4.2` ($10\text{ Hz}$ polling), `SW-§3.1` (mTLS 1.3), `COL-02` SRAM2 DMA lock.
* **Predecessor:** `WP-03` (`HARD-PHYS`).
* **Effort / Duration:** `64h` effort / `12 days` elapsed *(Parallel with `WP-04/05`)*.
* **Outputs:** Tagged firmware candidate `rc-evt-01` + logic-analyzer timing capture.
* **Exit Criterion:** Zero dropped Modbus frames over 24h soak under simultaneous TLS handshake + simulated flash logging.

### `WP-07`: Integrated EVT Functional, Thermal & IP67 Verification
* **Allocated Specs:** `CLI-§1.1`, `CLI-§2.4`, `REG-§6.1`, `REG-§6.2`.
* **Predecessor:** `WP-05` (`HARD-PHYS`), `WP-06` (`HARD-PHYS`).
* **Effort / Duration:** `36h` effort / `6 days` elapsed *(Critical Path)*.
* **Outputs:** Signed EVT Test Report (`EVT-RPT-001`) feeding `GATE-02`.
* **Exit Criterion:** Pass $1.5\text{ kV}$ HiPot isolation, $30\text{ min}$ at $1\text{ m}$ water immersion (IP67), and 8h $+65^\circ\text{C}$ chamber soak with LTE link integrity $\ge 99.5\%$.
````

---

## 7. Operational Protocol for Maintaining the Plan

1. **Never Erase Conflict History:** When a `[analytics, draft]` collision (`COL-XX`) is solved, move the resolution text into `99-DECISION-LEDGER.md` and lock the dependent Work Packages in `03-EXECUTION-DAG.md`. Do not silently rewrite history to pretend the project was always smooth.
2. **Enforce Modification Hygiene During Reviews:**
   * During a **`[pure-project, general-outlines]`** review, forbid discussions of minor component sizing—focus solely on gate criteria, critical paths, and buffer burn.
   * During an **`[analytics, draft]`** session, forbid setting rigid promise dates—focus exclusively on collapsing uncertainty ranges and retiring collisions.
3. **Sync with Product Documentation (`UDS-SDP`):** Every Work Package output in `03-EXECUTION-DAG.md` directly populates the As-Designed and As-Verified blocks of the downstream product dossier, guaranteeing zero discrepancy between *how the project was planned* and *what the artifact actually is*.