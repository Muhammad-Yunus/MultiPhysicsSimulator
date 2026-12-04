<div align="center">

# Multi Physics Simulator

**3D Coupled CFD Thermal, Airflow & RF Electromagnetic Phased-Array Simulation Platform**

[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=0D1117)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-0.45-C5F74F?style=for-the-badge&logo=drizzle&logoColor=0D1117)](https://orm.drizzle.team/)
[![RustFS S3](https://img.shields.io/badge/RustFS-S3_Object_Store-EA580C?style=for-the-badge&logo=amazons3&logoColor=white)](https://rustfs.com/)
[![OCCT](https://img.shields.io/badge/OpenCASCADE-STEP_%2F_IGES-0EA5E9?style=for-the-badge)](https://www.opencascade.com/)

</div>

---

<p align="center">
  <img src="docs/Screenshot_2026-12-04_135730.png" alt="Multi Physics Simulator 3D Coupled CFD & 16-Element 5G Phased Array Workspace" width="100%" />
</p>

<table>
  <tr>
    <td width="50%">
      <img src="docs/Screenshot_2026-12-04_135811.png" alt="Parametric Scripting IDE & Live S21 Telemetry" width="100%" />
      <p align="center"><sub><b>Parametric Scripting IDE</b> — Sandboxed JS physics hooks & sweep automation</sub></p>
    </td>
    <td width="50%">
      <img src="docs/Screenshot_2026-12-04_135818.png" alt="Solver & Numerical Compute Configuration" width="100%" />
      <p align="center"><sub><b>Numerical Solver Config</b> — LBM / FVM / FDTD algorithms & RF-CHT coupling</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/Screenshot_2026-12-04_135802.png" alt="Scenario Manager & Multi-Run Delta Comparison" width="100%" />
      <p align="center"><sub><b>Scenario Manager</b> — Nominal vs. Fan Failure & High Ambient delta runs</sub></p>
    </td>
    <td width="50%">
      <img src="docs/Screenshot_2026-12-04_135837.png" alt="Projects, PostgreSQL & RustFS CAD Artifacts" width="100%" />
      <p align="center"><sub><b>PostgreSQL & RustFS Artifacts</b> — Checksummed CAD & volumetric field storage</sub></p>
    </td>
  </tr>
</table>

---

## Core Capabilities

- **Multi-Format CAD Ingestion & Geometry-Aware Auto-Tagging**: Parses `.step`, `.stp`, `.iges`, `.stl`, `.obj`, and `.glb` assemblies via OpenCASCADE (`occt-import-js`), classifying radiating patches, dielectric substrates, ground/feed planes, heatsinks, and coaxial connectors by physical dimensions and surface colors.
- **3D Conjugate Heat Transfer (CHT) & Airflow Solver**: Real-time SSE-streamed solver supporting **LBM D3Q19/D3Q27 MRT**, **FVM SIMPLE (`k-ω SST`, `k-ε`, `Smagorinsky LES`)**, and **FDTD RF-CHT** coupling with directional flow axes (`±X`, `±Z`), per-part thermal dissipation (`W`), and 2D multi-plane field slices.
- **CAD-Correlated RF & Phased-Array Electromagnetic Engine**: Extracts physical patch footprint `(W, L)`, substrate thickness `h`, element count `N`, and inter-element spacing `d` directly from uploaded CAD bounding boxes to compute **S11**, **S21**, **VSWR**, **Smith Chart impedance**, **Far-Field Radiation Pattern (`RAD`)**, beam steering (`-45°` to `+45°`), and IEEE Touchstone (`.s2p`) exports.
- **Parametric Scripting & Engineering Copilot**: Embedded **CodeMirror 6** scripting runtime (`parametric_hooks.js`) for batch parameter sweeps alongside a Gemini-powered AI Engineering Copilot capable of inspecting geometry and tuning solver boundary conditions.

---

## Project Structure

```text
multiphysics-sim/
├── docs/                                # Documentation screenshots & visual assets
├── src/
│   ├── App.tsx                          # Main studio layout, state sync, and solver orchestration
│   ├── main.tsx                         # React entry point
│   ├── index.css                        # Tailwind CSS v4 + engineering dark CAD tokens
│   ├── shared/
│   │   └── types.ts                     # Shared TypeScript domain models (CAD, BC, S-Params, Runs)
│   ├── db/
│   │   ├── index.ts                     # PostgreSQL connection pool (split DB_* env config)
│   │   ├── schema.ts                    # Drizzle ORM tables (projects, assets, materials, runs)
│   │   └── drizzle.config.ts            # Drizzle Kit schema push configuration
│   ├── client/
│   │   ├── engine/
│   │   │   ├── cadBuilder.ts            # Three.js CAD mesh assembly, thermal colormap & streamlines
│   │   │   └── colormap.ts              # Engineering Turbo/Jet thermal & RF dB colormaps
│   │   └── components/
│   │       ├── Viewport3D.tsx           # WebGL2 3D canvas, orbit controls, section cuts & legends
│   │       ├── FieldSlice2D.tsx         # Interactive 2D X/Y/Z thermal, velocity & RF field slices
│   │       ├── SimulationTree.tsx       # Hierarchical CAD part visibility, isolation & BC tree
│   │       ├── PropertiesPanel.tsx      # Part physics role, material properties, BCs & beam steer
│   │       ├── TelemetryDrawer.tsx      # Convergence, S11/S21/VSWR/Smith/RAD plots & .s2p export
│   │       ├── ScriptingIde.tsx         # CodeMirror 6 parametric hook editor & sweep console
│   │       ├── CopilotPanel.tsx         # AI engineering assistant drawer
│   │       └── Modals.tsx               # CAD upload, solver config, scenario manager & artifacts
│   └── server/
│       ├── physics/
│       │   ├── cadParser.ts             # OCCT STEP/IGES + STL/OBJ tessellation & role inference
│       │   └── solverEngine.ts          # 3D CHT/CFD solver + Balanis cavity & phased-array RF model
│       ├── storage/
│       │   ├── repository.ts            # PostgreSQL persistence + local JSON store fallback
│       │   └── rustfs.ts                # S3-compatible RustFS client + local object cache fallback
│       └── ai/
│           └── copilot.ts               # @google/genai function-calling physics assistant
├── server.ts                            # Express API, Multer CAD upload, SSE stream & Vite middleware
├── docker-compose.yml                   # Local PostgreSQL 16 + RustFS S3 infrastructure stack
├── vite.config.ts                       # Vite + React + Tailwind v4 build config
├── tsconfig.json                        # Strict TypeScript compiler configuration
└── package.json                         # Scripts & runtime dependencies
```

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["React 19 + WebGL2 Client"]
        UI["Simulation Tree & Properties"]
        V3D["Three.js Viewport & 2D Slices"]
        IDE["CodeMirror Parametric IDE"]
        TEL["SSE Telemetry & RF Charts"]
    end

    subgraph Server["Express + TypeScript Backend (:3000)"]
        API["REST & Multer CAD API"]
        CAD["OCCT CAD Parser & Role Classifier"]
        SOL["3D CHT / CFD & Balanis RF Solver"]
        SSE["SSE Telemetry Streamer"]
        AI["Gemini Engineering Copilot"]
    end

    subgraph Storage["Persistence & Object Store"]
        PG["PostgreSQL 16 (Drizzle ORM)"]
        S3["RustFS S3 Object Storage"]
    end

    UI -->|PATCH BCs / Materials| API
    IDE -->|Batch Sweep| API
    API -->|STEP / IGES / STL| CAD
    CAD -->|Tessellated Meshes + SHA-256| S3
    CAD -->|Part Bounding Boxes & Roles| PG
    API -->|Start Run| SOL
    SOL -->|Live Residuals| SSE
    SSE -->|Real-time Convergence| TEL
    SOL -->|Volumetric Slices & S-Params| S3
    SOL -->|Run Summary & History| PG
    V3D <-->|3D Field & Mesh Payloads| S3
    AI <-->|Tool Calling| PG
```

1. **CAD Ingestion Pipeline**: Uploaded CAD files are checksummed (`SHA-256`), archived in **RustFS S3**, and tessellated into triangle meshes by `occt-import-js`. Each solid body is classified (`rf_antenna`, `pcb`, `enclosure`, `heatsink`, `heat_source`, `custom`) using explicit metadata, STEP RGB colors, and dimensional heuristics.
2. **Real-Time Coupled Solver & Streaming**: `executePhysicsSimulation` voxelizes CAD bounding boxes into a 3D Cartesian grid, performs directional upwind advection-diffusion relaxation (`LBM` / `FVM` / `FDTD`), couples dielectric/conductor RF losses, and streams logarithmic convergence checkpoints over **Server-Sent Events (`SSE`)**.
3. **CAD-Driven RF Synthesis**: `extractCadRfFeatures` computes resonant frequency $f_r$, cavity conductance $G_1$, mutual coupling $G_{12}$, thermal permittivity drift ($\varepsilon_r(T)$), complex reflection coefficient $\Gamma(f)$, and phased-array far-field beam steering directly from physical geometry.
4. **Resilient Persistence**: Project metadata, scenarios, materials, and simulation runs persist in **PostgreSQL** via **Drizzle ORM**, with automatic fallback to local filesystem storage (`.data/`) when external PostgreSQL or RustFS endpoints are offline.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 7, Tailwind CSS v4, Lucide Icons, Motion |
| **3D & Visualization** | Three.js (WebGL2), Custom SVG Scientific Charts (Convergence, S11/S21, VSWR, Smith, RAD), CodeMirror 6 |
| **Backend & API** | Node.js, Express 4, Multer, Server-Sent Events (SSE), `tsx` |
| **CAD & Physics Kernel** | `occt-import-js` (OpenCASCADE WASM), Custom 3D CHT/CFD & Balanis Phased-Array RF Solver |
| **Database & Storage** | PostgreSQL 16 (`pg`), Drizzle ORM + Drizzle Kit, RustFS (`@aws-sdk/client-s3`) |
| **AI Assistant** | `@google/genai` (Server-Side Function Calling Copilot) |

---

## How to Build

### Prerequisites
- **Node.js** `>= 20.x` and **npm** (or **bun**)
- **Docker & Docker Compose** (recommended for PostgreSQL 16 + RustFS S3)

### 1. Clone & Configure Environment

```bash
git clone <your-repo-url>
cd multiphysics-sim
cp .env.example .env
```

Update `.env` with your database, RustFS S3, and optional Gemini API credentials:

```env
# PostgreSQL (split connection variables)
DB_HOST=localhost
DB_PORT=5432
DB_NAME=multiphysics_sim
DB_USER=postgres
DB_PASSWORD=multiphysics_dev_pass
DB_SSL=false

# RustFS S3 Object Storage
RUSTFS_ENDPOINT=http://localhost:9000
RUSTFS_REGION=us-east-1
RUSTFS_ACCESS_KEY=rustfsadmin
RUSTFS_SECRET_KEY=rustfsadmin
RUSTFS_BUCKET=multiphysics-sim-artifacts

# Optional AI Engineering Copilot
GEMINI_API_KEY=your_gemini_api_key
```

### 2. Start Infrastructure & Push Schema

```bash
docker compose up -d
npm install
npm run db:push
```

> **Note:** If you skip PostgreSQL or RustFS, the backend gracefully falls back to local file persistence in `.data/` so you can still develop and run simulations immediately.

### 3. Typecheck, Build & Run Locally

```bash
# Typecheck
npm run lint

# Run development server (Express + Vite middleware on port 3000)
npm run dev

# Build production frontend bundle (outputs to dist/)
npm run build
```

---

## How to Deploy

### Option A: Single-Service Node.js Production Server (VM / Cloud Run / Render / Railway)

1. Build the Vite client bundle on the target host or CI runner:
   ```bash
   npm ci
   npm run build
   ```
2. Push Drizzle schema migrations to your managed PostgreSQL instance (`RDS`, `Cloud SQL`, `Supabase`, or self-hosted Postgres):
   ```bash
   npm run db:push
   ```
3. Start the production server with `NODE_ENV=production` on port `3000`:
   ```bash
   NODE_ENV=production npm start
   ```
   In production mode, `server.ts` serves the compiled static assets from `dist/` alongside `/api/*` REST endpoints and `/api/solver/stream/:runId` SSE streams on a single unified port (`3000`).

### Option B: Containerized Deployment

1. Provision external **PostgreSQL 16** (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL=true`) and **RustFS / S3-compatible bucket** (`RUSTFS_ENDPOINT`, `RUSTFS_ACCESS_KEY`, `RUSTFS_SECRET_KEY`, `RUSTFS_BUCKET`).
2. Package the application with `npm ci && npm run build`, expose port `3000`, and set the runtime entrypoint to `NODE_ENV=production npm start`.
3. Verify deployment health via:
   ```bash
   curl http://localhost:3000/api/health
   ```
