# Unified Documentary Standard for Specification-Driven Products (UDS-SDP)

**Version:** 2.0.0  
**Format:** Plain-Text Markdown (`.md`)  
**Scope:** Independent, cross-domain documentary standard for mechanical, electronic, software, formulated, and cyber-physical products built to external or negotiated Technical Specifications (TS).

---

## 1. Core Purpose & Three States of Truth

A **Specification-Driven Product (SDP)** exists to satisfy an explicit external mandate (the TS) rather than a self-defined retail contract. Documentation collapses when it merely mirrors ambiguous TS prose or fragments across vendor-locked PLM/CAD tools. UDS-SDP maintains unbroken synchronization across **three distinct states of truth** in plain-text Git repositories:

1. **Mandated Truth (*As-Specified*):** What the client, regulator, or stakeholder requested—frequently incomplete, contradictory, or phrased in vague prose.
2. **Engineered Truth (*As-Designed*):** The coherent physical, logical, or chemical architecture created within physics, manufacturing, and budget bounds.
3. **Empirical Truth (*As-Built / As-Verified*):** Actual serialized hardware, batch formulations, or tagged software builds, including real tolerances, substitutions, and measured test outcomes.

---

## 2. Typology & Epistemic Lifecycle

Classify both the **artifact** and the **incoming TS** before creating files.

### 2.1. Product Domain Archetypes

| Class Code | Domain Archetype | Ontological Focus | Critical Documentary Anchors |
| :--- | :--- | :--- | :--- |
| **`DOM-MECH`** | Discrete Mechanical | Geometry, kinematics, load paths | GD&T tolerances, material grades, finishes, datums |
| **`DOM-ELEC`** | Hardware & Electromechanical | Energy, signal integrity, thermal | Schematics, BOMs, pinouts, power/EMC bounds, IP rating |
| **`DOM-SOFT`** | Software & Data Systems | State, contracts, throughput | API/schema contracts, state machines, SLAs, build provenance |
| **`DOM-FORM`** | Formulated & Process-Bound | Stoichiometry, kinetics, batching | Formulations, mixing order, curing curves, shelf-life, SDS |
| **`DOM-SYST`** | Composite Cyber-Physical | Integration, emergent boundaries | Interface Control Docs (ICDs), cross-domain failure modes |

### 2.2. Incoming Technical Specification Archetypes

1. **Prescriptive TS (*"How to Build"*):** Dictates exact materials, libraries, or parts. *Risk:* over-constraint and obsolete lock-in. *Focus:* feasibility audits and formal deviation logging.
2. **Performance TS (*"What to Achieve"*):** Dictates outcomes and envelopes while leaving design open. *Risk:* hidden edge-case ambiguity. *Focus:* boundary definitions and derived requirements.
3. **Pathological TS (*"Chaotic Input"*):** Copy-pasted clauses, internal contradictions, qualitative adjectives (*"instantaneous," "robust"*). *Risk:* silent guessing. *Focus:* mandatory **Format C Triage** and **Normalization (Block 2)** before design begins.

### 2.3. Lifecycle States & Strict Maturity Invariant

Every UDS-SDP dossier or record carries one authoritative `lifecycle_state`:

* **`DRAFT`:** Exploratory deconstruction and open trade-offs. Not cleared for fabrication or release.
* **`BASELINE`:** Design freeze on *As-Designed* architecture and normalized requirements. Post-freeze changes require a Decision Ledger / ECN entry.
* **`REALIZED`:** Instance record reflecting actual built batch substitutions, serial configurations, or tagged commits.
* **`VERIFIED`:** Empirical verification evidence confirming compliance against `BASELINE` (or approved deviations).
* **`ARCHIVED`:** Immutable historical record (superseded / end-of-life).

**Strict Maturity Invariant:** Whenever `lifecycle_state` is anything other than `DRAFT` (`BASELINE`, `REALIZED`, `VERIFIED`, `ARCHIVED`), **zero** `[TBD ...]`, `[TBR ...]`, or `[OPT ...]` tokens may exist anywhere in that file. Every uncertainty must resolve into an approved requirement, a formal `[!ASSUMPTION]` with a risk owner, or an approved `[!DEVIATION]`.

---

## 3. Syntactic Kernel & Dual-Standard Adapter

UDS-SDP mirrors the syntactic conventions of **UPPA-MD (v2)** 1-to-1 so product documentation and project planning coexist seamlessly in one Git repository without an external core file.

### 3.1. Plain-Text Ergonomics & Source-of-Truth Discipline

* **Markdown Subset:** Strict CommonMark + GFM tables + Mermaid/ASCII diagrams.
* **Tables vs. Structured Cards:** Restrict GFM tables to **<= 5 narrow columns** (indexes, interface ports, BOM summaries). Dense records (`REQ-XX`, `VER-XX`, `DEC-XX`, lot measurements) **must** use `###` headings with bulleted `Key: Value` fields so terminal `cat` and `git diff` remain readable (`<= 140` chars/line).
* **Single Source of Truth by Reference:** Never copy-paste compiler flags, CI workflows, environment variables, or raw netlists into Markdown if an executable/machine-checked source file exists in the same Git repo. Link the exact path + Git tag/commit and document *only* non-obvious process invariants.
* **Binary Integrity (`assets/MANIFEST.sha256`):** Never embed manual SHA-256 hashes inside prose `.md` files (they rot on the next commit). Store CAD/Gerber/artifact checksums in an automated `assets/MANIFEST.sha256` file, frozen only at `BASELINE` or `REALIZED` release tags.

### 3.2. YAML Frontmatter & Unified Token Grammar

```yaml
---
doc_id: SDP-2026-HELIOS
title: HELIOS-EDGE Industrial Telemetry Gateway
doc_role: spec-normalization      # index | spec-normalization | architecture | composition | realization | verification | operations | decision-ledger | atomic-dossier | triage-brief | product-passport
product_class: DOM-SYST           # DOM-MECH | DOM-ELEC | DOM-SOFT | DOM-FORM | DOM-SYST
lifecycle_state: BASELINE         # DRAFT | BASELINE | REALIZED | VERIFIED | ARCHIVED
revision: 1.0.0-evt
spec_origin:
  ref: CLI-TS-402-v3.1
  archetype: Pathological/Hybrid
  date_received: 2026-03-20
normative_references:             # Strictly standards actually verified against in this dossier
  - IEC 60529 (IP67)
  - IEC 61010-1 (Ed 3.0)
owner: Systems Engineering
---
```

**Unified Inline Tokens (Mirrored with UPPA-MD v2):**
* `[TBD | Owner | YYYY-MM-DD | Default: <fallback>]` — Missing external parameter. **Default Assumption Governance Rule:** If a `Default:` value is declared in a `Format C Triage Brief` or `DRAFT` spec and passes `YYYY-MM-DD` without client counter-instruction, it converts via `DEC-XX` into a formal `[!ASSUMPTION]` (`ASM-XX`) naming the risk owner.
* `[TBR | Owner | Target/Condition]` — Preliminary engineering parameter pending simulation or prototype test.
* `[OPT-A vs OPT-B | By: YYYY-MM-DD]` — Mutually exclusive branch (`DRAFT` only).
* `[N/A | Reason]` — Conscious exclusion proving evaluation occurred.

**Standard Callout Tags:** `[!NOTE]`, `[!ASSUMPTION]`, `[!COLLISION]`, `[!DEVIATION]`, `[!RISK]`.  
*(Note: Keep normative statements declarative and active; move engineering rationale into blockquotes or `Rationale:` sub-bullets.)*

### 3.3. Operating Modes: Standalone vs. Paired with UPPA-MD v2

| Function | Standalone Mode (`UDS-SDP` Only) | Paired Mode (`UDS-SDP v2` + `UPPA-MD v2`) |
| :--- | :--- | :--- |
| **Requirement Normalization** | **Owned by `UDS-SDP`** (`01-SPEC-NORMALIZATION.md` / `Format C`). | **Owned by `UDS-SDP`**. `UPPA-MD` imports `REQ-XX` and `ASM-XX` IDs directly into `COL-XX` and `WP-XX`. |
| **Schedule & Multi-Spec Collisions** | Out of scope (only technical deviations logged). | **Owned by `UPPA-MD`** (`02-SPEC-COLLISIONS.md` and `03-EXECUTION-DAG.md`). |
| **Decision & Deviation Ledger** | Stored in `07-DECISION-LOG.md` (`Block 8`). | **Single shared ledger** (`99-DECISION-LEDGER.md` / `Block 8`). Entries use `DEC-XX` (plus optional `DEV-XX` ref) tagged `[PRODUCT]`, `[PLAN]`, or `[BOTH]`. |
| **Artifact Flow** | Standalone documentation lifecycle. | `UPPA-MD` `WP-XX` outputs populate `UDS-SDP` Blocks 3–6 and `Format D` Passports. |

---

## 4. Eight Modular Documentary Blocks (`B1–B8`)

Blocks `B1–B8` are functional modules decoupled from Markdown heading numbers; omit inapplicable modules or mark them `[N/A | Reason]`.

### `B1`: Identity, Provenance & System Boundary
* Technical abstract (3–5 sentences, zero marketing adjectives), explicit **Out-of-Scope Exclusion List**, and an ASCII/Mermaid **Boundary Diagram** showing custody, power, fluid, mechanical, and data crossings.

### `B2`: Specification Normalization, Derived Reqs & Traceability
* **External Mandate Ingestion:** Quotes or anchors raw TS clauses (`TS §X`), classifies defects (*Ambiguous*, *Contradictory*, *Unverifiable*, *Over-constrained*), and rewrites them into atomic, testable `REQ-XX` entries.
* **Derived & Failure-Mode Requirements (`DERIVED`):** Architectural choices in `B3` and failure modes (brownouts, sensor open/short circuits, watchdog recovery, pre-potting self-tests) generate internal requirements that were never in the TS. Tag their origin explicitly as `DERIVED` (`FMEA` / `B3`) and bind them to `VER-XX` like any client requirement.

### `B3`: Functional, Physical & Interface Architecture
* White-box architecture bridging intent and implementation: load paths and datum schemes (`DOM-MECH`), power trees and isolation barriers (`DOM-ELEC`), state machines and persistence (`DOM-SOFT`), reaction/phase sequences (`DOM-FORM`), plus an **Interface Control Matrix** defining every port, flange, or API contract.

### `B4`: Materiality, Composition & Operating Envelope
* **Critical-to-Function BOM / Tech Stack:** Exact grades, versions, and substitution bans (e.g., `ASTM A240 316L`, `STM32U575`, never `"Stainless Steel"` or `"Latest Python"`).
* **Operating vs. Survival Envelopes:** Nominal accuracy envelope separated from non-operating storage/transit survival margins, plus RoHS/REACH/licensing boundaries.

### `B5`: Realization & Critical Process Invariants
* Documents *only* product-specific fabrication, build, flashing, torque, curing, or assembly invariants where deviation breaks the artifact (do not rewrite generic CNC/Docker manuals; link build scripts by path/tag).

### `B6`: Verification Protocol (`BASELINE`) vs. Empirical Records (`REALIZED`)
* **Strict Separation of Plan vs. Instance:**
  * `05-VERIFICATION.md` (`BASELINE`) defines the static **Verification Matrix** (`VER-XX -> REQ-XX`), taxonomy (`INSP | ANAL | DEMO | TEST`), acceptance thresholds, required equipment precision, and sampling rules (`100%`, `FAI`, `Lot Sample`).
  * Actual measured values live in separate **Instance Records** (`records/LOT-XX.md`, `records/REL-vX.Y.Z.md`, or `Format D` Passports) so Batch 02 never overwrites or bloats Batch 01.

### `B7`: Operation, Residual Hazards & Lifecycle Boundaries
* Residual hazards not designed out (high voltage, hot surfaces, stored pressure, destructive API endpoints), preventative calibration/maintenance schedules, and safe decommissioning/erasure paths.

### `B8`: Engineering Decision, Deviation & Change Impact Ledger
* Append-only ledger (`DEC-XX`) recording triggers, alternatives, approvals, and **Delta-Verification / Regression Scope**: whenever a post-`BASELINE` change occurs (firmware patch, supplier change, ECN), the entry must list the exact subset of `VER-XX` checks required to re-certify `VERIFIED` state without re-running unaffected tests.

---

## 5. Assembly Profiles, Applicability & Linter Rules

### 5.1. Four Canonical Formats

| Format | Profile Tier | Structure | Target Use Case |
| :--- | :--- | :--- | :--- |
| **`Format A`: Atomic Dossier** | **Lite** | Single `.md` (`150–450` lines) | Discrete machined parts, brackets, cables, single microservices |
| **`Format B`: Modular System Dossier** | **Full** | Directory `00..07` + `records/` + `assets/` | Multi-discipline machinery, embedded hardware+FW, distributed systems |
| **`Format C`: Specification Triage Brief** | Pre-Design | Boundary + Anomaly Table + `[TBD \| Default:]` list | Issued within 48h of receiving a flawed TS before committing contracts |
| **`Format D`: As-Built Product Passport** | Handover | Serial/Lot/Commit ID + applied `DEC-XX` + measured `VER-XX` + safety limits | Delivered per shipment, batch, or tagged software release |

**Format B Directory Layout:**

```text
SDP-2026-HELIOS/
├── 00-INDEX.md                   # B1: Abstract, Scope, Boundary, Metadata
├── 01-SPEC-NORMALIZATION.md      # B2: External TS & DERIVED REQ-XX Cards
├── 02-ARCHITECTURE.md            # B3: Subsystems, ICDs, Diagrams, TOL-XX
├── 03-COMPOSITION-ENVELOPE.md    # B4: Critical BOM / Stack, Envelopes
├── 04-REALIZATION.md             # B5: Critical Process Invariants (links CI/CAD)
├── 05-VERIFICATION.md            # B6: Static BASELINE Verification Protocol
├── 06-OPERATIONS-SAFETY.md       # B7: Hazards, Maintenance, Decommissioning
├── 07-DECISION-LOG.md            # B8 (or symlink/shared 99-DECISION-LEDGER.md in Paired Mode)
├── records/                      # Empirical instance results (LOT-01.md, REL-v1.0.md)
└── assets/                       # Drawings, schematics + auto-generated MANIFEST.sha256
```

### 5.2. Automated Validation Rules (Linter Specification)

1. **Maturity Gate:** If `lifecycle_state != DRAFT`, fail if regex matches `\[TBD|\[TBR|\[OPT`.
2. **Traceability Closure:** Every `REQ-XX` must reference at least one `VER-XX`, and every `VER-XX` must map back to at least one `REQ-XX`.
3. **Dangling Reference Check:** Every `ASM-XX`, `TOL-XX`, `DEV-XX`, and `DEC-XX` cited anywhere in text must resolve to an explicit definition block.
4. **Normative Header Integrity:** Every external standard cited in normative clauses (e.g., `IEC 60529`, `ISO 2768`) must appear in YAML `normative_references`.
5. **Reference Integrity:** In `BASELINE`/`VERIFIED`, relative asset paths and `MANIFEST.sha256` entries must resolve without broken links.
6. **Table Width Hygiene:** Warn if any GFM table has `> 5` columns or lines exceeding `140` characters.

---

## 6. Editorial Discipline (Anti-Standardese)

| Anti-Pattern (Bureaucratic Prose) | Root Defect | Clean UDS-SDP Formulation |
| :--- | :--- | :--- |
| *"Ensure optimal reliability and seamless interaction per modern best practices."* | Unverifiable adjectives | *"MTBCF `>= 10,000 h` at nominal load; UI ACK latency `<= 100 ms` (`ASM-04`)."* |
| *"Make sure the bracket does not break under normal working conditions."* | Passive hedge; undefined failure | *"Sustain `4.5 kN` static axial load with `>= 2.0` safety factor against `0.2%` offset yield."* |
| *"Implement appropriate thermal dissipation measures."* | Zero actionable parameters | *"Chassis touch surface `<= +70°C` at `+65°C` ambient under `6.5 W` steady load (`REG-§6.2`)."* |

---

## 7. Skeleton Templates (Copy-Paste Ready)

```markdown
### `REQ-XX`: <Concise Requirement Title>
* **Origin:** `<TS §X.Y | DERIVED (B3 / FMEA)>` *(Defect if TS: Ambiguous | Contradictory | Unverifiable)*
* **Original Mandate:** *"<Verbatim TS quote or [N/A — Internal Architectural Requirement]>"*
* **Normalized Clause:** <Single measurable, verifiable engineering requirement>
* **Disposition:** COMPLIANT | INTERPRETED (`ASM-XX`) | NEGOTIATED (`DEC-XX`) | DERIVED
* **Verification Ref:** `VER-XX`

### `VER-XX`: <Verification Method Title>
* **Linked Req:** `REQ-XX`
* **Method & Sample:** `<INSP | ANAL | DEMO | TEST>` | Sample: `<100% | FAI (N units) | Lot Sample>`
* **Procedure & Instrumentation:** <Controlled stimulus, test fixture, minimum TUR/calibration>
* **Acceptance Threshold:** <Quantitative pass/fail bounds>

### `LOT-XX` / `REL-vX.Y` Record Header (`REALIZED` / `VERIFIED`)
* **Baseline Ref:** `<doc_id>` `rev <X.Y.Z>` (Git tag: `<tag>`)
* **Scope:** Serials `<S/N range>` | Batch `<ID>` | Commit `<SHA>`
* **Applied Deviations:** `<DEC-XX | None>`
* **Measured Summary:** `<VER-XX>: <Actual measured min/max/mean> -> PASS | FAIL`

### `DEC-XX` (`YYYY-MM-DD`) — <Decision / ECN Title> `[PRODUCT | PLAN | BOTH]`
* **Trigger:** `<TS contradiction / Prototype failure / Supplier EOL>`
* **Decision & Justification:** <Chosen resolution + quantitative basis>
* **Delta-Verification Scope:** Re-run `<VER-XX, VER-YY>`; `<VER-ZZ>` unaffected
* **Authority:** <Approver + external ref>
```

---

## 8. Reference Exemplar: Project HELIOS-EDGE (`Format B`, Paired with `UPPA-MD v2`)

This condensed **Format B** dossier corresponds directly to **`PLAN-2026-HELIOS`** in `UPPA-MD v2 §8`. Design baseline files (`00..06`) reflect **`GATE-02` (`EVT Baseline`, `W06`)**, while `records/EVT-LOT-01.md` captures actual empirical test data from **`WP-08` (`W12`)**.

### `00-INDEX.md` (`B1: Identity & System Boundary`)

```markdown
---
doc_id: SDP-2026-HELIOS
title: HELIOS-EDGE Industrial Telemetry Gateway
doc_role: index
product_class: DOM-SYST
lifecycle_state: BASELINE
revision: 1.0.0-evt
spec_origin:
  ref: CLI-TS-402-v3.1
  archetype: Pathological/Hybrid
  date_received: 2026-03-20
normative_references:
  - IEC 60529 (IP67)
  - IEC 61010-1 (Ed 3.0)
  - IEC 61326-1 (Ed 3.0)
  - IPC-A-610 (Class 2)
  - ISO 2768-mK
  - RFC 8446 (TLS 1.3)
paired_plan: PLAN-2026-HELIOS
owner: Systems Engineering
---

# HELIOS-EDGE Industrial Telemetry Gateway (`B1: Boundary`)

The **HELIOS-EDGE** is an IP67 industrial solar-inverter telemetry gateway polling 16 downstream inverters over isolated RS-485 Modbus RTU and transmitting encrypted payloads via LTE Cat-M1 (`TLS 1.3` mTLS). It operates continuously in fanless outdoor enclosures up to `+65°C` solar ambient.

* **In Scope:** Main + isolated RS-485 daughterboard PCBAs, finned aluminum IP67 enclosure, `STM32U575` bootloader + RTOS telemetry firmware, production test harness.
* **Out of Scope:** Cloud MQTT ingestion broker, external field power/RS-485 wiring harnesses, cellular SIM carrier contracts.

```text
  [9-60V DC + 48V Sense + RS-485] ==(IP67 Gland)==> +-------------------------+
                                                     |  HELIOS-EDGE (160x110)  | ==> [LTE Cat-M1 Antenna]
                                                     |  [Iso Moat | STM32U575] |
                                                     +-------------------------+
```
```

---

### `01-SPEC-NORMALIZATION.md` (`B2: Normalized & Derived Requirements`)

```markdown
---
doc_id: SDP-2026-HELIOS
title: HELIOS-EDGE — Specification Normalization & Traceability
doc_role: spec-normalization
product_class: DOM-SYST
lifecycle_state: BASELINE
revision: 1.0.0-evt
owner: Systems Engineering
---

# Specification Normalization (`B2`)

> [!COLLISION | DEC-01]
> Raw TS demanded IP67 fanless `160x110x55 mm` enclosure (`CLI-§2.4`) and `+65°C` solar ambient (`CLI-§1.1`) without thermal margin for `6.5 W` dissipation. Resolved via extruded finned lid + modem gap pad + hot-surface warning (`REG-§6.2`) in `PLAN-2026-HELIOS DEC-01`.

> [!ASSUMPTION | ASM-01]
> **Context:** `CLI-§2.1` specifies `9–60 V DC` supply without industrial transient or reverse-polarity limits.  
> **Adopted Bound:** Designed for continuous reverse-polarity protection to `-60 V DC` and `72 V` 100 ms surge clamping (accepted via `Format C` Default Rule on `2026-03-27`).

> [!ASSUMPTION | ASM-02]
> **Context:** `B3` mechanical stack-up requires defined gap-pad compression to guarantee `R_th <= 2.7 K/W` across manufacturing tolerances.  
> **Adopted Bound:** Thermal gap pad compressed `25–35%` nominal thickness (`TOL-01`).

### `REQ-01`: Sealed IP67 Enclosure & Touch-Temperature Safety
* **Origin:** `CLI-§2.4`, `REG-§6.2` *(Defect: Unconstrained thermal surface limit)*
* **Original Mandate:** *"Compact waterproof outdoor box compliant with industrial safety."*
* **Normalized Clause:** Fanless enclosure within `160 x 110 x 55 mm` envelope shall meet **IEC 60529 IP67** (`1 m` / `30 min`), use extruded finned lid (`DEC-01`), and carry laser-etched hot-surface warning (`REG-§6.2`).
* **Disposition:** NEGOTIATED (`DEC-01`)
* **Verification Ref:** `VER-01`

### `REQ-02`: High-Ambient Thermal Operating Margin
* **Origin:** `CLI-§1.1` *(Defect: Unstated internal component limit)*
* **Original Mandate:** *"Continuous operation in +65°C solar field ambient."*
* **Normalized Clause:** System shall operate continuously from `-30°C` to `+65°C` ambient while maintaining internal LTE modem case temperature `<= +85°C` (`<= +81°C` design simulation target).
* **Disposition:** INTERPRETED (`DEC-01`)
* **Verification Ref:** `VER-02`

### `REQ-03`: Reinforced Field-to-Logic Galvanic Isolation
* **Origin:** `REG-§6.1`
* **Original Mandate:** *"Reinforced isolation between 48 V solar sense / RS-485 and logic ground (Overvoltage Cat II)."*
* **Normalized Clause:** PCB shall enforce `>= 5.0 mm` creepage/clearance via a `6.5 mm` unrouted 4-layer isolation moat (`TOL-02`, `DEC-03`) and withstand `1.5 kV` RMS HiPot for `60 s`.
* **Disposition:** COMPLIANT (`DEC-03`)
* **Verification Ref:** `VER-03`

### `REQ-04`: Deterministic `10 Hz` Modbus RTU Polling
* **Origin:** `CLI-§4.2`
* **Original Mandate:** *"Poll 16 inverters reliably at 10 Hz with real-time alarms."*
* **Normalized Clause:** Isolated RS-485 port shall poll 16 Modbus RTU nodes at `10 Hz` (`100 ± 2 ms` cycle) with zero dropped frames over `24 h` under concurrent LTE transmit and OTA write load.
* **Disposition:** COMPLIANT (`DEC-02`)
* **Verification Ref:** `VER-04`

### `REQ-05`: Hardware-Backed Secure Boot & mTLS 1.3
* **Origin:** `SW-§3.1`, `MFG-§2.1`
* **Original Mandate:** *"ECDSA P-256 hardware mTLS; approved reel MCU only."*
* **Normalized Clause:** Firmware shall verify ECDSA P-256 boot signatures and establish upstream `RFC 8446 (TLS 1.3)` mTLS sessions using `STM32U575` internal PKA without external HSM (`DEC-02`).
* **Disposition:** NEGOTIATED (`DEC-02`)
* **Verification Ref:** `VER-05`

### `REQ-06`: Fail-Safe Dual-Bank OTA Rollback
* **Origin:** `SW-§4.0` *(Defect: Unquantified recovery time)*
* **Original Mandate:** *"Safe dual-bank firmware rollback."*
* **Normalized Clause:** Dual-bank True RWW flash partitioning shall execute atomic rollback to last verified image in `< 400 ms` upon unexpected power loss during OTA flash write (`DEC-02`).
* **Disposition:** INTERPRETED (`DEC-02`)
* **Verification Ref:** `VER-06`

### `REQ-07`: Radiated & Conducted EMC Margin
* **Origin:** `REG-§7.2`
* **Original Mandate:** *"Comply with industrial EMC emissions."*
* **Normalized Clause:** Radiated and conducted emissions shall satisfy **IEC 61326-1 Class A** with `>= 6.0 dB` margin below statutory limits *(Phase 3 shielding branch tracked in `PLAN COL-04`)*.
* **Disposition:** COMPLIANT
* **Verification Ref:** `VER-07`

### `REQ-08`: Wide-Range Protected DC Power Input
* **Origin:** `CLI-§2.1` *(Defect: Omitted fault limits)*
* **Original Mandate:** *"Powered from 9–60 V DC solar auxiliary bus."*
* **Normalized Clause:** Power stage shall operate across `9.0–60.0 V DC`, survive `-60 V DC` continuous reverse polarity, and clamp `72 V` `100 ms` surge transients (`ASM-01`).
* **Disposition:** INTERPRETED (`ASM-01`)
* **Verification Ref:** `VER-08`

### `REQ-09`: Brownout Watchdog & Thermal Interface Compression
* **Origin:** `DERIVED` (`B3` Architecture / FMEA)
* **Original Mandate:** `[N/A — Derived from STM32U575 & finned lid coupling]`
* **Normalized Clause:** MCU shall trigger hardware brownout reset at `<= 2.7 V` rail collapse and enforce `2.0 s` independent watchdog recovery; enclosure assembly shall compress modem gap pad `25–35%` (`TOL-01`, `ASM-02`).
* **Disposition:** DERIVED (`ASM-02`)
* **Verification Ref:** `VER-09`
```

---

### `02-ARCHITECTURE.md`, `03-COMPOSITION-ENVELOPE.md` & `04-REALIZATION.md` (`B3–B5`, Condensed)

```markdown
---
doc_id: SDP-2026-HELIOS
title: HELIOS-EDGE — Architecture, Composition & Realization
doc_role: architecture
product_class: DOM-SYST
lifecycle_state: BASELINE
revision: 1.0.0-evt
owner: Systems Engineering
---

# Architecture, Composition & Realization (`B3–B5`)

## 1. Signal & Isolation Topology (`B3`)

```mermaid
flowchart LR
    PWR[9-60V DC In] -->|RevPol + Iso DC-DC| MCU[STM32U575 + PKA]
    BUS[48V Sense + RS-485] -->|6.5mm Moat + ISO1410| MCU
    MCU -->|UART DMA in SRAM2| LTE[LTE Cat-M1 Modem]
    LTE -->|Gap Pad TOL-01| LID[Finned Aluminum Lid]
```

| Interface | Geometry / Standard | Parameters | Protection / Sealing |
| :--- | :--- | :--- | :--- |
| **Power & Field I/O** | M16 / M12 IP67 bulkhead glands | `9–60 V DC`; isolated RS-485 (`115.2 kbps`) | `1.5 kV` RMS barrier; `-60 V` rev-pol FET |
| **RF Bulkhead** | SMA Female IP67 bulkhead | `50 Ohm`, LTE Cat-M1 bands | Internal Viton flange O-ring |
| **Mechanical Envelope** | `ISO 2768-mK` | `160.0 x 110.0 x 55.0 mm` | Fluorosilicone cover gasket (EVT baseline) |

* **Critical Tolerances (`TOL-XX`):**
  * **`TOL-01` (Gap-Pad Compression):** Uncompressed `2.00 ± 0.15 mm` pad compressed to `1.30–1.50 mm` (`25–35%`) between modem RF shield and lid boss (`ASM-02`).
  * **`TOL-02` (Isolation Moat):** Minimum `6.50 +0.50/-0.00 mm` unrouted copper clearance across all 4 PCB layers (`DEC-03`).

## 2. Critical-to-Function BOM & Envelope (`B4`)

| Item | Exact Spec / Part | Domain | Substitution Rule |
| :--- | :--- | :--- | :--- |
| **Enclosure Body / Lid** | `ADC12` Die-Cast Base + `6063-T5` Extruded Finned Lid | `DOM-MECH` | No smooth-lid substitution (`DEC-01`) |
| **Thermal Gap Pad** | Bergquist `GP3000S30`, `2.0 mm` (`3.0 W/m·K`) | `DOM-FORM` | Locked per `TOL-01` |
| **MCU & Transceiver** | `STM32U575RIT6` + TI `ISO1410` | `DOM-ELEC` | No external HSM substitution (`DEC-02`) |
| **Firmware Source** | Repo `helios-fw`, tag `evt-baseline-v1.0` | `DOM-SOFT` | Build defined strictly in `fw/CMakeLists.txt` |

* **Operating Envelope:** `-30°C` to `+65°C` ambient; `IP67` (`1 m / 30 min`). **Survival Storage:** `-40°C` to `+85°C`.

## 3. Process Invariants & Asset Provenance (`B5`)

1. **PCB Workmanship:** Fabricate and inspect to **IPC-A-610 Class 2**; routed isolation slot width `>= 1.6 mm` inside `6.5 mm` copper moat (`TOL-02`).
2. **Flash Partition Lock:** Bootloader and RWW linker map (`fw/linker/stm32u5_rww.ld`) must keep RS-485 DMA buffers strictly in `SRAM2`; compiler/CI settings live exclusively in `.github/workflows/build.yml` (do not duplicate flags here).
3. **Lid Torque & Gasket Seat:** Tighten 4x M4 captive stainless screws in cross-pattern to `1.8 ± 0.1 N·m`; visually verify continuous gap-pad contact imprint on EVT teardown.
4. **Artifact Checksums:** Frozen CAD STEP and Gerber hashes are verified in `assets/MANIFEST.sha256` at Git tag `v1.0.0-evt`.
```

---

### `05-VERIFICATION.md` (`B6: Static BASELINE Protocol`) & `06-OPERATIONS-SAFETY.md` (`B7`)

```markdown
---
doc_id: SDP-2026-HELIOS
title: HELIOS-EDGE — Verification Protocol & Safety Boundaries
doc_role: verification
product_class: DOM-SYST
lifecycle_state: BASELINE
revision: 1.0.0-evt
owner: Systems Engineering
---

# Verification Protocol (`B6`) & Operations (`B7`)

## 1. Static Verification Matrix (`BASELINE`)

### `VER-01`: IP67 Immersion & Hot-Surface Marking
* **Linked Req:** `REQ-01`
* **Method & Sample:** `TEST` + `INSP` | Sample: `FAI (2 units)` for dunk, `100%` for marking
* **Procedure & Threshold:** Post-thermal-cycle immersion in `1.0 m` dyed water for `30 min` (`0` internal moisture); verify permanent laser-etched `> +70°C` warning icon (`REG-§6.2`).

### `VER-02`: `+65°C` Thermal Chamber Soak
* **Linked Req:** `REQ-02`
* **Method & Sample:** `TEST` | Sample: `FAI (2 units)`
* **Procedure & Threshold:** `8 h` steady soak at `+65 ± 1°C` under full `10 Hz` polling + LTE transmit bursts; internal modem case thermocouple `<= +85°C` (`<= +81°C` target), LTE packet integrity `>= 99.5%`.

### `VER-03`: Reinforced Isolation Moat & `1.5 kV` HiPot
* **Linked Req:** `REQ-03`
* **Method & Sample:** `INSP` + `TEST` | Sample: `100%`
* **Procedure & Threshold:** Optical/Gerber verification of `6.5 mm` moat (`TOL-02`); `1.5 kV` RMS AC applied for `60 s` between `48 V`/RS-485 field pins and logic ground (`leakage < 50 uA`, zero breakdown).

### `VER-04`: `24 h` Concurrent Modbus & OTA Stress
* **Linked Req:** `REQ-04`
* **Method & Sample:** `TEST` | Sample: `FAI (2 units)` + `100%` 5-min production screen
* **Procedure & Threshold:** Logic analyzer capture over `24 h` polling 16 simulated slaves at `10 Hz` (`100 ± 2 ms`) during active `TLS 1.3` sessions and Bank 2 OTA erase/writes (`0` dropped frames).

### `VER-05`: Secure Boot & `TLS 1.3` mTLS Verification
* **Linked Req:** `REQ-05`
* **Method & Sample:** `TEST` + `INSP` | Sample: `100%`
* **Procedure & Threshold:** Reject tampered/unsigned firmware image on boot; verify `RFC 8446` mTLS handshake with hardware ECDSA P-256 leaf cert against test broker.

### `VER-06`: HIL Mid-OTA Power-Pull Rollback
* **Linked Req:** `REQ-06`
* **Method & Sample:** `TEST` | Sample: `CI / Release Gate (50 trials)`
* **Procedure & Threshold:** Automated relay cuts `24 V` supply randomly during Bank 2 OTA programming; `50/50` trials recover to prior valid image in `< 400 ms`.

### `VER-07`: IEC 61326-1 Class A EMC Pre-Scan
* **Linked Req:** `REQ-07`
* **Method & Sample:** `TEST` | Sample: `FAI (1 unit)`
* **Procedure & Threshold:** Semi-anechoic chamber radiated (`30 MHz–1 GHz`) and conducted emissions scan; `>= 6.0 dB` margin below Class A quasi-peak limit.

### `VER-08`: Wide Input Sweep & Fault-Tolerance Check
* **Linked Req:** `REQ-08`
* **Method & Sample:** `TEST` | Sample: `100%` (`9–60 V`) + `FAI (2 units)` (reverse/surge)
* **Procedure & Threshold:** Nominal operation at `9.0 V`, `24.0 V`, `60.0 V DC`; survive `5 min` at `-60 V DC` and `5x` `72 V / 100 ms` surges with zero hardware damage.

### `VER-09`: Brownout Watchdog & Gap-Pad Imprint
* **Linked Req:** `REQ-09`
* **Method & Sample:** `TEST` + `INSP` | Sample: `FAI (2 units)`
* **Procedure & Threshold:** Ramp input down to trigger clean reset at `<= 2.7 V`; stall main loop to verify `2.0 s` watchdog recovery; teardown confirms `25–35%` pad compression (`TOL-01`).

## 2. Operations, Residual Hazards & Lifecycle (`B7`)

* **Thermal Burn Hazard (`REG-§6.2`):** Finned top cover reaches `+78°C` at `+65°C` ambient. Install inside restricted-access enclosures or maintain etched hazard label; allow `20 min` cool-down before unpowered service.
* **Field Isolation & Maintenance:** De-energize `48 V` solar sense inputs prior to opening lid. Replace cover gasket and `2.0 mm` thermal gap pad whenever enclosure is opened after `> 12 months` service.
* **End-of-Life:** Execute cryptographic erasure command (`erase-keys`) before hardware recycling to purge device ECDSA private keys from `STM32U575` internal flash.
```

---

### `records/EVT-LOT-01.md` (`VERIFIED / CONDITIONAL` Empirical Instance Record)

```markdown
---
doc_id: SDP-2026-HELIOS-EVT01
title: HELIOS-EDGE — EVT Lot 01 Empirical Verification Record
doc_role: product-passport
product_class: DOM-SYST
lifecycle_state: REALIZED
revision: 1.0.0-evt
baseline_ref: SDP-2026-HELIOS (v1.0.0-evt, tag rc-evt-01)
owner: Test Engineering
---

# Empirical Verification Record: `EVT-LOT-01` (`WP-08` Output)

* **Scope:** Serials `HE-EVT-001` through `HE-EVT-010` (`8/10` passed incoming AOI/X-ray; `2` units held for rework).
* **Applied Baseline Decisions:** `DEC-01`, `DEC-02`, `DEC-03` (shared ledger: `PLAN-2026-HELIOS/99-DECISION-LEDGER.md`).

### Measured Results Summary (`EVT-LOT-01`)
* **`VER-01` (IP67 & Marking):** `0` moisture ingress on `HE-EVT-001, -002` after `30 min @ 1 m`; laser marking verified `8/8` -> **PASS**
* **`VER-02` (`+65°C` Soak):** Max modem case temp `+79.4°C` (`+5.6°C` margin to `+85°C`); LTE link integrity `99.8%` -> **PASS**
* **`VER-03` (Isolation & HiPot):** `6.55 mm` measured moat; max HiPot leakage `1.8 uA @ 1.5 kV` across `8/8` units -> **PASS**
* **`VER-04` (`24 h` Modbus/OTA):** `100.01 ms` mean cycle, `0` dropped frames across `864,000` polls -> **PASS**
* **`VER-05` (Secure Boot/mTLS):** Unsigned binary rejected; `TLS 1.3` mTLS handshake avg `19.4 ms` -> **PASS**
* **`VER-06` (Power-Pull Rollback):** `50/50` HIL power cuts recovered in `312 ms` max -> **PASS**
* **`VER-07` (EMC Pre-Scan):** Peak spur at `184 MHz` leaves **`+4.1 dB` margin** (below `6.0 dB` target) -> **FAIL (Drives `PLAN COL-04`)**
* **`VER-08` (Power Input/Surge):** Clean regulation `9.0–60.0 V`; survived `-60 V` & `72 V` surges -> **PASS**
* **`VER-09` (Brownout/Gap-Pad):** Reset at `2.68 V`; watchdog at `1.98 s`; teardown pad thickness `1.38 mm` (`31%` compression) -> **PASS**

> [!RISK | COL-04 Escalation]
> `EVT-LOT-01` is cleared for functional sign-off except `VER-07` (`+4.1 dB` vs. `>= 6.0 dB` EMC target). Empirical scan data transfers directly to `PLAN-2026-HELIOS/02-SPEC-COLLISIONS.md` (`COL-04`) to select `OPT-A` gasket tuning vs. `OPT-B` RF shield can prior to `GATE-03` Phase 3 tooling release.
```