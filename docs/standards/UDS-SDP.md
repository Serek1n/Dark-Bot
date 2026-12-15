# Unified Documentary Standard for Specification-Driven Products (UDS-SDP)

**Format:** Plain-text Markdown (`.md`)  
**Scope:** Independent, cross-domain engineering, manufacturing, hardware, and software products developed to external or negotiated Technical Specifications (TS).

---

## 1. Epistemological Foundation & Scope

A **Specification-Driven Product (SDP)** differs fundamentally from a commercial off-the-shelf (COTS) product. An off-the-shelf product defines its own market contract; an SDP exists to satisfy an explicit, externally constrained mandate—the **Technical Specification (TS)**.

Documentation for an SDP fails when it behaves as passive bureaucracy—merely mirroring the initial specification or recording fragmented design artifacts. In reality, specification-driven creation exposes a structural tension across **three distinct states of truth**:

1. **The Mandated Truth (As-Specified):** What the client, regulator, or internal stakeholder requested. In practice, raw specifications are frequently incomplete, internally contradictory, over-constrained, or phrased in vague qualitative prose.
2. **The Engineered Truth (As-Designed):** The coherent physical, logical, or chemical architecture created to satisfy the mandate within real-world physics, budgets, and manufacturability.
3. **The Empirical Truth (As-Built / As-Verified):** The actual artifact produced, including real tolerances, material substitutions, firmware revisions, empirical test results, and field deviations.

The core purpose of this standard is to **maintain unbroken, honest synchronization between these three truths** in plain-text Markdown, ensuring total independence from proprietary Product Lifecycle Management (PLM) vendors, specific CAD tools, or regional regulatory bureaucracies.

---

## 2. Comprehensive Typology

Before selecting document formats or writing sections, an author must classify both the **artifact** and the **specification** governing it. Applying software templates to cast alloys—or rigid mechanical drafting schemas to distributed APIs—produces mechanical clutter.

### 2.1. Product Domain Typology

| Class Code | Domain Archetype | Primary Ontological Focus | Critical Documentary Anchors |
| :--- | :--- | :--- | :--- |
| **`DOM-MECH`** | **Discrete Mechanical & Structural** | Geometry, kinematics, structural integrity | GD&T tolerances, material grades, surface finishes, datum schemes, load paths |
| **`DOM-ELEC`** | **Hardware & Electromechanical** | Energy, signal integrity, thermal dissipation | Schematics, BOMs, pinouts, power budgets, EMC/EMI boundaries, enclosure IP |
| **`DOM-SOFT`** | **Digital, Software & Data Systems** | State, logic, throughput, interfaces | API contracts, state machines, data schemas, SLAs, dependency trees, runtime environments |
| **`DOM-FORM`** | **Formulated & Process-Bound** | Stoichiometry, kinetics, batch consistency | Formulations, mixing sequences, environmental tolerances, shelf-life, safety data |
| **`DOM-SYST`** | **Composite / Cyber-Physical Systems** | Integration, emergent behavior, boundaries | Interface Control Documents (ICDs), subsystem allocation, cross-domain failure modes |

### 2.2. Technical Specification Archetypes (Input Quality)

A documentary standard must anticipate the condition of the incoming TS:

1. **Prescriptive TS (*"How to Build"*):** Specifies exact materials, dimensions, libraries, or algorithms. *Primary risk:* Over-constraint leading to impossible tolerances or obsolete component lock-in. Documentation must emphasize **feasibility audits and variance approvals**.
2. **Performance / Functional TS (*"What to Achieve"*):** Specifies outcomes, loads, latencies, or environmental envelopes while leaving implementation open. *Primary risk:* Hidden ambiguity in unstated edge cases. Documentation must emphasize **boundary definitions and derived requirements**.
3. **Pathological / Legacy TS (*"Chaotic Input"*):** Characterized by copy-pasted clauses from unrelated standards, ambiguous adjectives (*"reliable," "modern," "high-strength"*), internal contradictions, and omitted parameters. *Primary risk:* Engineering teams either guess silently or parrot nonsense back. Documentation must enforce **Specification Normalization** (Section 4.2) before design begins.

### 2.3. Documentary Lifecycle States

Every SDP document file carries an explicit epistemic state indicating how much authority its contents hold:

* **`DRAFT` (Exploratory):** Working analysis, specification deconstruction, unresolved ambiguities. Not cleared for fabrication or coding.
* **`BASELINE` (Design Freeze):** Mutual agreement on *As-Designed* architecture and normalized requirements. Changes require formal deviation logging.
* **`REALIZED` (As-Built):** Updated post-production/compilation to reflect actual batch substitutions, serial configurations, and final code commits.
* **`VERIFIED` (Accepted):** Complete with empirical test evidence confirming compliance against the baseline (or approved deviations).
* **`ARCHIVED` (Superseded / End-of-Life):** Retained strictly as an immutable historical record.

---

## 3. Markdown Architecture & Syntactic Discipline

Plain-text Markdown is chosen for archival durability (decades-long readability without specialized viewers), Git/diff compatibility, and dual human/machine parseability. To prevent dialect fragmentation, this standard adheres strictly to **CommonMark + GitHub Flavored Markdown (GFM) tables**, augmented with three minimal conventions.

### 3.1. Minimalist YAML Frontmatter (Metadata Layer)

Every root or standalone dossier begins with a clean YAML header. Avoid sprawling metadata schemas; include only attributes useful for indexing, lineage, and programmatic querying.

```yaml
---
doc_id: SDP-2026-0412-A
title: Inline Ultrasonic Flow Manifold (Rev C)
product_class: DOM-SYST            # From Section 2.1
lifecycle_state: VERIFIED          # DRAFT | BASELINE | REALIZED | VERIFIED | ARCHIVED
revision: 2.1.0
spec_origin:
  ref: TS-CLIENT-884-v3
  archetype: Pathological/Hybrid   # Prescriptive | Performance | Pathological
  date_received: 2026-01-14
normative_references:              # Only standards actually verified against
  - ISO 2768-mK
  - IEC 60529 (IP67)
owner: Systems Engineering
---
```

### 3.2. Epistemic Distinction: Normative vs. Informative

Never blend hard obligations with helpful background commentary inside the same sentence. Use visual structure to separate binding facts from engineering rationale:

* **Normative clauses** use direct, active declarative language with measurable parameters and explicit identifiers (e.g., `REQ-04`, `TOL-02`).
* **Informative commentary** (why a choice was made, historical context, vendor notes) uses clean blockquotes or dedicated *Rationale* sub-bullets.

### 3.3. Semantic Callout Blocks

To ensure graceful degradation across any Markdown viewer (from GitHub to terminal `cat` to Obsidian), use standardized blockquote callouts:

```markdown
> [!DEVIATION | DEV-03]
> **Affected Clause:** TS §4.2 (Housing Material)  
> **Mandate vs. Reality:** TS specifies 304 Stainless Steel; realized using 316L Stainless Steel due to chloride exposure identified in fluid profile (§2.1). Approved by Client ECN-19.

> [!ASSUMPTION | ASM-01]
> **Context:** TS omits ambient storage temperature limits.  
> **Adopted Bound:** Designed and verified for non-condensing storage between -20°C and +60°C.
```

Standard callout tags permitted under this standard: `[!NOTE]`, `[!ASSUMPTION]`, `[!DEVIATION]`, `[!RISK]`, `[!AMBIGUITY]`.

### 3.4. Visual & Quantitative Embedding

* **Spatial & Logical Diagrams:** Prefer **Mermaid** (for flowcharts, state machines, sequence diagrams, and block architectures) and **fixed-width ASCII diagrams** (for pinouts, packet framing, and quick mechanical stack-ups) over unversionable raster screenshots. External binary CAD drawings or PCB Gerbers must be linked via relative paths alongside explicit SHA-256 hashes or revision tags if precision rendering is required.
* **Mathematics & Tolerances:** Use LaTeX (`$...$` / `$$...$$`) for equations, and explicit bilateral/unilateral notation for tolerances (e.g., `$24.00 \pm 0.05\text{ mm}$` or `24.00 +0.02/-0.00 mm`). Avoid ambiguous symbols like `~` or "approx." in normative specs.

---

## 4. Modular Documentary Blocks

Rather than forcing every project into a bloated monolithic template, UDS-SDP defines **eight self-contained documentary blocks**. Authors assemble only the blocks relevant to their product's complexity and domain.

---

### Block 1: Identity, Provenance & System Boundary
* **Analytical Purpose:** Establishes unambiguously what the product *is*, what it *is not*, where its physical/logical interfaces terminate, and how it relates to the governing TS.
* **Required Elements:**
  * Concise technical abstract (3–5 sentences, plain English, zero marketing language).
  * **Scope Exclusion List** ("Out of Scope"): Crucial for preventing scope creep (e.g., *"Excludes upstream power conditioning, field mounting brackets, and cloud ingestion backend"*).
  * **Boundary Diagram:** Visual definition of inputs, outputs, energy/data/material crossings, and custody borders.

---

### Block 2: Specification Normalization & Traceability Matrix
* **Analytical Purpose:** **The single most critical block when dealing with flawed or clumsy TS documents.** It acts as a cognitive refinery: ingesting raw, ambiguous, or contradictory TS prose and converting it into clean, atomic, testable engineering clauses without erasing traceability to the original text.
* **Processing Protocol for Poorly Written Specs:**
  1. **Quote Verbatim (or Anchor):** Reference the exact source clause (`TS §3.1.4`), even if poorly phrased.
  2. **Classify Defect (if any):** Mark as *Ambiguous*, *Contradictory*, *Unverifiable*, or *Over-constrained*.
  3. **Normalize into Engineering Requirement:** Rewrite as a single verifiable proposition with explicit tolerances, metrics, or pass/fail criteria.
  4. **Declare Disposition:** State whether the normalized text is *Exact Compliance*, *Interpreted (Assumed)*, or *Waived/Modified (Deviation)*.
* **Standard Structure:**

| Req ID | TS Source | Original Mandate (Condensed/Quoted) | Normalized Engineering Clause | Status / Disposition | Verification Ref |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`REQ-01`** | TS §2.1 | *"Must withstand harsh washdown environments."* | Enclosure shall meet **IEC 60529 IP66/IP67**; seals resistant to 2% NaOH at 60°C. | `INTERPRETED` (`ASM-02`) | `VER-01` |
| **`REQ-02`** | TS §4.5 | *"Response time must be instantaneous."* | End-to-end sensor-to-CANbus latency $\le 15\text{ ms}$ at 99th percentile load. | `NEGOTIATED` (`DEV-01`) | `VER-04` |

---

### Block 3: Functional & Structural Architecture
* **Analytical Purpose:** Maps *how* the product fulfills the normalized requirements. Bridges black-box intent and white-box implementation.
* **Domain Adaptations:**
  * `DOM-MECH`: Kinematic chains, sub-assembly hierarchy, primary load paths, critical datum surfaces.
  * `DOM-ELEC`: Functional block diagram, power tree (rails, quiescent/peak currents), isolation barriers, clock domains.
  * `DOM-SOFT`: Module boundaries, state transition diagrams, concurrency model, data persistence flows.
  * `DOM-FORM`: Reaction pathways, phase equilibria, dispersion architecture.
* **Required Element:** An explicit **Interface Control Matrix** listing every external physical port, API endpoint, mounting flange, or fluid coupling—with mating geometry, protocol, electrical ratings, or chemical compatibility.

---

### Block 4: Materiality, Composition & Operating Envelope
* **Analytical Purpose:** Captures the physical or digital substrate of the product and the environmental boundaries within which it remains valid.
* **Required Elements:**
  * **Bill of Materials (BOM) / Technology Stack:** Distinguishes *Critical-to-Function* items (no unauthorized substitution permitted) from *Commodity* items. Include exact standards/versions (e.g., `ASTM A240 316L` or `Rust 1.82.0 / tokio 1.40`, never just `"Stainless Steel"` or `"Latest Python"`).
  * **Operating & Survival Envelopes:** Define both **Nominal Operating Limits** (where accuracy/SLA holds) and **Absolute Survival Limits** (non-operating storage/transit, overload margins before permanent damage).
  * **Prohibited Substances / Licensing Constraints:** RoHS/REACH compliance, export restrictions, or open-source license boundaries (e.g., GPL contamination exclusions).

---

### Block 5: Realization, Craftsmanship & Build Protocol
* **Analytical Purpose:** Documents *how the product comes into existence* and guards against "tribal knowledge" loss between design and production/deployment.
* **Domain Adaptations:**
  * `DOM-MECH`: Machining sequence where order matters, weld specifications, heat-treatment curves, critical assembly torque specs, thread-locking compounds.
  * `DOM-ELEC`: PCB stack-up, impedance control rules, conformal coating masks, firmware flashing & provisioning sequence.
  * `DOM-SOFT`: Deterministic build steps, compiler flags, environment variables, containerization base digests, database migration hooks.
  * `DOM-FORM`: Addition order, shear rates, curing temperature ramps, holding times.
* **Rule of Economy:** Do not rewrite general industry manuals (e.g., don't explain how to run a CNC mill). Document *only* the product-specific process invariants where deviation ruins the artifact.

---

### Block 6: Verification, Metrology & Acceptance
* **Analytical Purpose:** Closes the loop between the normalized requirements (Block 2) and empirical proof. A requirement without an explicit verification method is merely a wish.
* **Standard Test Taxonomy:**
  * **`INSP` (Inspection):** Visual, dimensional measurement (CMM, micrometer), code static analysis.
  * **`ANAL` (Analysis):** FEA simulation, thermal modeling, formal proofs, worst-case circuit analysis.
  * **`DEMO` (Demonstration):** Functional execution under nominal scenarios without precision instrumentation.
  * **`TEST` (Empirical Test):** Quantitative measurement under controlled stimuli with calibrated instrumentation.
* **Required Elements:**
  * **Verification Matrix** linking every `REQ-XX` to a `VER-XX` method, acceptance threshold, required equipment precision (Test Uncertainty Ratio), and sample size (100% unit test vs. First Article Inspection [FAI] vs. Batch sampling).
  * **As-Tested Summary / Non-Conformance Disposition:** Recording actual measured values alongside pass/fail status, not bare checkmarks.

---

### Block 7: Operation, Maintenance & Lifecycle Boundaries
* **Analytical Purpose:** Guides safe deployment, sustainment, calibration drift control, and responsible retirement.
* **Required Elements:**
  * **Safety & Hazard Analysis:** Residual risks that could not be designed out (pinch points, stored energy, high voltages, toxic residues, destructive API calls).
  * **Preventative Maintenance & Calibration Schedule:** Wear components, seal replacement intervals, sensor recalibration drift windows, dependency patching cadence.
  * **Decommissioning & Disposal:** Safe depowering, chemical neutralization, cryptographic erasure, or recyclable disassembly pathways.

---

### Block 8: Engineering Deviation & Decision Log (EDL)
* **Analytical Purpose:** Serves as an append-only historical ledger explaining *why* the product looks the way it does, especially when reality forced compromises against the TS. Prevents future engineers from "fixing" intentional workarounds.
* **Format:** Combines lightweight Architecture Decision Records (ADRs) with Manufacturing/Specification Deviation Notices:
  * **ID & Date**
  * **Trigger** (e.g., *TS contradiction, component obsolescence, failed prototype thermal test*)
  * **Options Considered**
  * **Decision & Justification**
  * **Approval Authority & Impact on Baseline**

---

## 5. Standardized Document Formats (Assembly Profiles)

Depending on product complexity, authors organize the modular blocks into one of **four canonical formats**.

### Format A: The Atomic Dossier (Single-File `.md`)
* **Use Case:** Discrete machined parts, custom brackets, small tooling fixtures, single-purpose scripts/microservices, simple cable harnesses.
* **Structure:** One self-contained `.md` file containing Blocks 1, 2, 4, 5, 6, and 8 (condensed). Total length typically 150–500 lines.

### Format B: The Modular System Dossier (Directory Architecture)
* **Use Case:** Complex machinery, custom electronics with firmware, multi-service software architectures, turnkey equipment.
* **Canonical Tree Structure:**

```text
SDP-2026-0412_FlowManifold/
├── 00-INDEX.md                   # Block 1 (Abstract, Scope, Navigation, Metadata)
├── 01-SPEC-NORMALIZATION.md      # Block 2 (TS Deconstruction & Traceability Matrix)
├── 02-ARCHITECTURE.md            # Block 3 (Subsystems, ICDs, Diagrams)
├── 03-COMPOSITION-ENVELOPE.md    # Block 4 (BOM/Tech Stack, Operating Limits)
├── 04-REALIZATION.md             # Block 5 (Fabrication, Build, Assembly, Calibration)
├── 05-VERIFICATION.md            # Block 6 (Test Protocols, FAI Results, Acceptance)
├── 06-OPERATIONS-SAFETY.md       # Block 7 (Hazards, Maintenance, Disposal)
├── 07-DECISION-LOG.md            # Block 8 (Append-only ADRs and Deviations)
└── assets/                       # Referenced artifacts (hash-verified or tagged)
    ├── drawings/
    ├── schematics/
    └── test-logs/
```

### Format C: The Specification Triage Brief (Pre-Design Audit)
* **Use Case:** Issued *immediately* upon receiving a messy, pathological, or incomplete TS—before signing fixed-price contracts or committing engineering hours.
* **Structure:** Contains **Block 1** (Proposed Boundary), a **Red-Flag Anomaly Table** (listing contradictions, missing data, and unbuildable tolerances in the client TS), and a **Clarification Request List (`[TBD-BY-CLIENT]`)** with default engineering assumptions that take effect unless countered by a deadline.

### Format D: The As-Built Product Passport (Handover Artifact)
* **Use Case:** Delivered alongside physical shipments or software releases for specific serial numbers or build tags.
* **Structure:** Frozen snapshot linking the specific **Serial/Batch/Commit ID** to the verified `BASELINE` dossier, enumerating **applied deviations**, **actual measured acceptance data** (calibration certificates, checksums), and **operator safety limits**.

---

## 6. Editorial Discipline: Processing Flawed Inputs Without Bureaucratic Noise

The utility of documentation degrades rapidly when authors replicate the stylistic vices of legalistic specifications. UDS-SDP enforces strict prose hygiene.

### 6.1. Eliminating "Standardese" and Hollow Tautologies

Replace passive, circular, or decorative phrasing with quantitative statements of physical or logical fact.

| Anti-Pattern (Clumsy / Mechanical) | Root Defect | Clean UDS-SDP Formulation |
| :--- | :--- | :--- |
| *"The system shall ensure optimal reliability and seamless user interaction in accordance with modern industry best practices."* | Unverifiable adjectives; circular reference to unnamed practices. | *"Mean Time Between Critical Failures (MTBCF) $\ge 10{,}000\text{ h}$ under nominal load. UI command acknowledgment latency $\le 100\text{ ms}$."* *(Logged as `ASM-04` if derived from vague TS).* |
| *"It is necessary to make sure that the bracket does not break under normal working conditions."* | Passive hedging; undefined "normal conditions" and "break." | *"Bracket shall sustain a static axial load of $4.5\text{ kN}$ with a minimum safety factor of $2.0$ against yield ($0.2\%$ offset)."* |
| *"Appropriate measures must be implemented regarding thermal dissipation."* | Bureaucratic filler with zero actionable design parameter. | *"Chassis surface temperature shall not exceed $55^\circ\text{C}$ at $40^\circ\text{C}$ ambient under continuous $120\text{ W}$ dissipation."* |

### 6.2. Honest Handling of Uncertainty

Never silently invent numbers to fill gaps in a TS, and never leave gaps invisible. Use standardized explicit markers:

* `[TBD-CLIENT | Deadline: YYYY-MM-DD]` — Parameter cannot be derived by engineering and requires client authority.
* `[TBR-ENG | Target: X]` — Preliminary engineering estimate subject to prototyping/simulation confirmation (*To Be Resolved*).
* `[N/A | Reason]` — Explicitly proves a standard section was evaluated and found inapplicable (distinguishing conscious exclusion from accidental omission).

### 6.3. Separating Intent from Compliance Fiction

When a TS contains an impossible or counterproductive demand, **never alter the historical record of the TS to pretend it was always sensible**, and **never write vague documentation to hide a necessary workaround**. Document the contradiction transparently in Block 2 (`TS §X asks for A and B, which are mutually exclusive`), record the negotiated resolution in Block 8 (`DEV-XX`), and verify against the resolved baseline.

---

## 7. Reference Exemplar: Atomic Dossier with Pathological Spec Recovery

The following example illustrates **Format A (Atomic Dossier)** applied to a hybrid electromechanical assembly (`DOM-SYST`) built from a messy, partially contradictory client Technical Specification. Notice how the format stays compact, human-readable, verifiable, and free of bureaucratic padding.

````markdown
---
doc_id: SDP-2026-019-MANIFOLD
title: Inline Coolant Telemetry Manifold (Model ICTM-40)
product_class: DOM-SYST
lifecycle_state: VERIFIED
revision: 1.2.0
spec_origin:
  ref: ACME-TS-771-RevB
  archetype: Pathological/Hybrid
  date_received: 2026-02-03
normative_references:
  - ISO 2768-fH (General mechanical tolerances)
  - IEC 60529 (IP67 Ingress Protection)
  - ISO 11898-2 (High-speed CAN physical layer)
owner: Mechatronics Group
---

# Inline Coolant Telemetry Manifold (Model ICTM-40)

## 1. Identity, Provenance & System Boundary

The **ICTM-40** is a custom inline fluid manifold integrating dual PT1000 temperature probes, a MEMS differential pressure transducer, and an isolated CAN 2.0B telemetry node. It monitors dielectric-glycol coolant loops in mobile industrial inverters.

* **In Scope:** Machined aluminum manifold body, wet-side sensors, potted interface PCB, M12 external bulkhead connector, embedded acquisition firmware (`v1.2.0`).
* **Out of Scope:** Upstream pump control, external braided hoses, vehicle wiring harness, and host SCADA telemetry parsing.

```text
  [Coolant In] ===(3/4" SAE ORB)===> +-----------------------+ ===(3/4" SAE ORB)===> [Coolant Out]
                                     |  ICTM-40 Manifold     |
  [24V DC + CAN] --(M12 5-pin A)-->  |  [2x PT1000 + Diff-P] |
                                     +-----------------------+
```

---

## 2. Specification Normalization & Traceability Matrix

> [!AMBIGUITY | AMB-01]
> Original TS (`ACME-TS-771-RevB`) mandated both "lightweight anodized aluminum body" (§2.1) and "zero galvanic degradation with raw copper radiator loops using pure deionized water" (§3.4), while omitting electrical isolation specs. Resolved via material/fluid clarification (`DEV-01`, `ASM-01`).

| Req ID | TS Source | Original Mandate | Normalized Engineering Clause | Disposition | Ver Ref |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`REQ-01`** | §2.1, §3.4 | *"Aluminum body; non-corrosive with coolant."* | Body machined from **6061-T6**, Type III hard-coat anodized ($50 \pm 5\,\mu\text{m}$); restricted strictly to inhibited 50/50 Ethylene Glycol (`OAT` inhibitor). | `NEGOTIATED` (`DEV-01`) | `VER-01` |
| **`REQ-02`** | §2.3 | *"High pressure capability."* | Max Operating Pressure (MOP): **$6.0\text{ bar}$**; Proof Pressure: **$12.0\text{ bar}$** for $5\text{ min}$ without permanent deformation or weep. | `INTERPRETED` (`ASM-01`) | `VER-02` |
| **`REQ-03`** | §4.1 | *"Accurate temperature and flow."* | Temp accuracy **$\pm 0.3^\circ\text{C}$** ($-20^\circ\text{C}$ to $+110^\circ\text{C}$); pressure accuracy **$\pm 1.5\%$ FS** ($0\text{–}4\text{ bar}$ diff). *(Flow calculated by host via calibrated $\Delta P$ curve).* | `INTERPRETED` (`ASM-02`) | `VER-03` |
| **`REQ-04`** | §5.0 | *"Waterproof automotive connector."* | Interface via single **M12 5-pin A-coded** male bulkhead; sealed assembly rated **IP67** ($1\text{ m}$ immersion / $30\text{ min}$). | `COMPLIANT` | `VER-04` |
| **`REQ-05`** | §5.2 | *"Standard CAN telemetry."* | **CAN 2.0B** ($500\text{ kbps}$), isolated transceiver ($1500\text{ V}_{\text{rms}}$), broadcast frame `0x3A2` at **$10\text{ Hz}$**. | `INTERPRETED` (`ASM-03`) | `VER-05` |

> [!ASSUMPTION | ASM-01]
> Client pump datasheet caps dead-head pressure at $4.2\text{ bar}$; MOP set to $6.0\text{ bar}$ ($1.4\times$ margin), proof pressure at $12.0\text{ bar}$. Accepted silently past client review deadline 2026-02-18.

---

## 3. Architecture & Interface Contracts

### 3.1. Logical Signal Flow

```mermaid
flowchart LR
    T1[PT1000 Inlet] -->|24-bit Sigma-Delta ADC| MCU[STM32G431]
    T2[PT1000 Outlet] -->|24-bit Sigma-Delta ADC| MCU
    DP[MEMS Diff-P Sensor] -->|SPI / 16-bit| MCU
    MCU -->|UART/Isolated SPI| ISO[ISO1042 CAN Transceiver]
    ISO -->|CANH / CANL| M12[M12 5-Pin Bulkhead]
    PWR[9–36V DC Input] -->|Buck + Isolated DC-DC| MCU
```

### 3.2. Electrical & Mechanical Interface Matrix

| Port / Feature | Standard / Geometry | Pinout / Parameters | Sealing / Protection |
| :--- | :--- | :--- | :--- |
| **Fluid Ports (In/Out)** | SAE J1926-1 (`3/4"-16 UNF` ORB) | Max engagement torque: $45 \pm 3\text{ N}\cdot\text{m}$ | Viton (FKM) 90-durometer O-ring |
| **Electrical Bulkhead** | IEC 61076-2-101 (M12, 5-pin A-code) | `1`: Shield, `2`: +V ($9\text{–}36\text{ V}$), `3`: GND, `4`: CANH, `5`: CANL | Potted cavity + M12 Viton flange seal |
| **CAN Payload (`0x3A2`)** | Little-Endian, $8\text{ bytes}$, $100\text{ ms}$ period | `B0..1`: $T_{\text{in}}$ ($0.01^\circ\text{C/bit}$), `B2..3`: $T_{\text{out}}$, `B4..5`: $\Delta P$ ($1\text{ mbar/bit}$), `B6`: Fault Flags, `B7`: CRC-8 | Internal $120\,\Omega$ terminator **omitted** (external bus) |

---

## 4. Composition, Materials & Operating Envelope

### 4.1. Critical-to-Function BOM (Substitutions Prohibited Without ECN)

| Item | Specification / Part Number | Domain | Purpose / Constraint |
| :--- | :--- | :--- | :--- |
| **Body Block** | Aluminum `6061-T6`, AMS 2469 Type III Anodize | `DOM-MECH` | Structural containment; anodized bores masked on O-ring lands? **No**, full anodize inside threads/lands (`TOL-01`). |
| **Temp Probes** | Heraeus `M222 PT1000 Class AA` in `316L` thermowell | `DOM-ELEC` | Direct immersion probes; Viton seals. |
| **Diff-P Die** | Honeywell `ABP2` series (fluid-isolated stainless diaphragm) | `DOM-ELEC` | Wetted `316L` diaphragm; incompatible with raw acids. |
| **Potting Compound** | MG Chemicals `832HD` Black Epoxy | `DOM-FORM` | Thermal stability $-40^\circ\text{C}$ to $+140^\circ\text{C}$; prevents condensation bridging. |
| **Firmware** | `ictm40-fw` tag `v1.2.0` (SHA-256: `e3b0c442...`) | `DOM-SOFT` | Built with `arm-none-eabi-gcc 13.2.1` (`-O2`, deterministic build). |

### 4.2. Environmental Envelope

* **Operating Fluid Temperature:** $-20^\circ\text{C}$ to $+110^\circ\text{C}$ (continuous).
* **Ambient Air Envelope:** $-30^\circ\text{C}$ to $+85^\circ\text{C}$; survival storage down to $-40^\circ\text{C}$ (drained).
* **Vibration Survival:** $10\text{–}500\text{ Hz}$, $5\text{ G}_{\text{rms}}$ tri-axial (per mobile inverter chassis profile).

---

## 5. Realization & Critical Process Invariants

1. **Post-Anodize Thread Gauging:** Machine `3/4"-16 UNF` threads to pre-plate allowance so final Type III hardcoat ($50\,\mu\text{m}$ build-up) passes Class 2B Go/No-Go gauge verification without chasing threads post-anodize (chasing strips corrosion barrier).
2. **Sensor Torque & Sealant:** Install `316L` PT1000 thermowells with `15 ± 1 N·m` dry torque on lubricated Viton O-rings (Krytox GPL 205). **Do not use PTFE tape** (risk of flake ingestion into downstream inverter cold plates).
3. **PCB Flashing & Vacuum Potting:** Flash and run automated bench self-test *prior* to potting. Degas `832HD` epoxy under $-0.95\text{ bar}$ vacuum for $10\text{ min}$ before pour; cure $4\text{ h}$ at $65^\circ\text{C}$.

---

## 6. Verification & Acceptance Summary (First Article + Batch)

| Ver ID | Linked Req | Method | Procedure & Acceptance Threshold | Sample | Measured Outcome (Lot 01) | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`VER-01`** | `REQ-01` | `INSP` | Eddy-current thickness check on anodized housing + cert review (`6061-T6` + anodize). | 100% | $48\text{–}53\,\mu\text{m}$ coat; mill certs archived. | **PASS** |
| **`VER-02`** | `REQ-02` | `TEST` | Hydrostatic fixture at $12.0\text{ bar}$ ($22^\circ\text{C}$ water) held $5\text{ min}$. Zero pressure drop ($< 0.05\text{ bar}$), zero visible weep. | 100% | Max drop $0.01\text{ bar}$ across 10 units. | **PASS** |
| **`VER-03`** | `REQ-03` | `TEST` | Fluke 1524 reference bath at $0^\circ\text{C}, 50^\circ\text{C}, 100^\circ\text{C}$; Druck DPI611 pressure check at $0, 2, 4\text{ bar}$. | 100% | Max $\Delta T$ error: $0.14^\circ\text{C}$; Max $\Delta P$ error: $0.8\%$ FS. | **PASS** |
| **`VER-04`** | `REQ-04` | `TEST` | Post-thermal-shock immersion in $1.0\text{ m}$ dyed water for $30\text{ min}$; $1000\text{ V}$ Hipot isolation check. | FAI (2 units) | Zero moisture ingress; leakage $< 1\,\mu\text{A}$. | **PASS** |
| **`VER-05`** | `REQ-05` | `TEST` | CANalyzer bus logging for $1\text{ h}$ under $80\%$ synthetic bus load; verify period $100 \pm 2\text{ ms}$ and valid CRC-8. | 100% | Mean period $100.02\text{ ms}$, 0 dropped/corrupt frames. | **PASS** |

---

## 7. Engineering Deviation & Decision Log (EDL)

* **`DEV-01` (2026-02-11) — Rejection of Deionized Water Compatibility on Aluminum Housing:**
  * *Trigger:* Client TS §3.4 requested uninhibited DI water alongside §2.1 aluminum housing. DI water strips passivation layers on aluminum and accelerates galvanic pitting with upstream copper cold plates.
  * *Decision:* Either switch body to 316L Stainless Steel ($+1.4\text{ kg}$ weight, $+180\%$ machining cost) or lock fluid spec to inhibited ethylene glycol (`OAT`).
  * *Resolution:* Client approved inhibited glycol baseline via email confirmation (`Ref: ACME-MSG-20260212`); unit laser-etched `"USE INHIBITED GLYCOL ONLY"`.
````

---

## 8. Implementation Checklist for Adopters

To deploy UDS-SDP cleanly across an engineering organization or freelance practice:

1. **Adopt Version Control:** Store `.md` dossiers alongside source code, CAD native files, or fabrication packs in Git. Treat `BASELINE` transitions as tagged commits (`v1.0-baseline`).
2. **Deploy Triage First:** Whenever a new TS arrives, generate **Format C (Triage Brief)** within 48 hours. Never absorb contradictory specs silently into private notebooks.
3. **Prune Ruthlessly:** If a block adds no predictive, manufacturable, or verifiable value for a given product class, omit it or mark it `[N/A]`. A crisp, honest 2-page dossier always outperforms an unmaintained 60-page boilerplate monument.