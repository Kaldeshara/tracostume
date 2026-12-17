# TRACostume

TRACostume manages the costumes of a dance troupe: a photo gallery you can search in plain words,
a QR code on every storage unit (box, bag, clothes rail) that shows what is inside, and a record of
what goes in and out of the container and who has it.

## Stack

- **Frontend & API:** [SvelteKit 3](https://svelte.dev/docs/kit) (Svelte 5 runes, TypeScript, adapter-node)
- **Database:** PostgreSQL 16 with [Prisma 7](https://www.prisma.io/)
- **Auth:** Email/password with secure HTTP-only session cookies
- **UI:** Tailwind CSS 4, mobile first, installable as a web app (PWA)
- **Translations:** [Paraglide](https://inlang.com/m/gerre34r/library-inlang-paraglideJs), French and English (`messages/*.json`)
- **Photos:** S3-compatible bucket (Railway) in production, local disk in development
- **QR codes:** generated with `qrcode`; scanned with the browser `BarcodeDetector` API, with a
  WebAssembly fallback (`barcode-detector` + `zxing-wasm`) for iPhones
- **Container map:** inline SVG (`PlanView.svelte`, `WallView.svelte`), no drawing library
- **Semantic search:** `multilingual-e5-small` through [transformers.js](https://huggingface.co/docs/transformers.js)
  on the server CPU; the model (130 MB) is downloaded to `MODELS_DIR` on first start and needs
  about 500 MB of RAM

## Features

- **Gallery** — photos of every piece, identical pieces grouped on one card ("×10") with their
  locations summed up; filters by category, condition, box and status.
- **Search in plain words** — "une robe brillante pour un numéro années 20" works: a small
  multilingual language model running on the server (free, no API) ranks pieces by meaning, and
  pieces containing the typed words come first. Accents and plurals are ignored. Tags on pieces
  (theme, era, style) are what make searches by idea work, so keep them rich.
- **Labels on storage units, not on clothes** — each unit (plastic or cardboard box, canvas bag,
  clothes rail, other) and the container get a QR label; pieces are not labelled. Each physical
  piece is still its own record (its loans, condition and history), and identical pieces are grouped
  ("Jupe flamenco ×10 · 36–42"). Creating an item with sizes `36, 38, 38, 40` creates one piece per
  size. Old piece links (`/q/<code>`) keep working.
- **The unit page** — the main screen in the container, opened by scanning a unit's label: its
  contents grouped by model with counts, sizes and conditions, and its last check. From there:
  **take out** (how many of each model, per size if needed, then lend or move to another unit),
  **put in** (pieces coming back from loans, by borrower, or found with the search, by default those
  stored nowhere; returning closes the loan) and **check the contents** (lower the count of what is
  not found: those pieces become lost, and the check is recorded). Every member can open a unit;
  dancers see its contents, repairers only the pieces needing care.
- **Container map** (`/map`) — a plan of the container seen from above, with the door, every
  storage unit (plastic box, cardboard box, canvas bag, clothes rail, other) and how many pieces it
  holds; units sharing floor space show as one stack. A view per wall shows what stands against it
  from floor to ceiling. Search a unit by name or code; "See on the map" from a piece, a selection
  or a show list highlights the units holding those pieces. Keepers add units (the kind gives the
  size, a free spot is found), drag a stack to move it (it snaps to the walls and its neighbours),
  turn, resize, put a unit on another, reorder a stack, undo, and edit the container's inside
  dimensions and door side; every move is also possible with buttons. Admins remove empty units.
  The plan and the walls print. Until the container is measured, a 20 ft container is assumed.
- **In and out** — keepers check pieces out to a member or anyone else (with a due date and a
  reason), return them to a box, move them, and track their condition (to wash, to repair…).
  Every change is kept in the piece's history.
- **Scanner** — a scan opens the unit (or the container, or a piece from an older label). Labels
  also work with the phone's own camera app (they encode `https://<site>/q/<code>`).
- **Offline scanner** — inside the container, without signal: the scanner page still opens (once
  visited online), a scanned unit shows its contents from a copy kept on the phone, and take-out and
  put-in actions are queued and sent when the connection is back, with the time they were done.
- **Sets and shows** (`/lists`) — costume sets (pieces worn together) and show preparation lists.
  Select a list's pieces to see where they are, print their units' labels or check them all out at
  once; save
  the current selection as a list.
- **Selection — "Where are they?"** — pick pieces in the gallery or by scanning; the selection page
  groups them by box (with its location) and by borrower, and offers bulk actions and the labels of
  their units.
- **Loans and reminders** — overdue and due-this-week loans, grouped by borrower, with a
  ready-made reminder text message. Overdue counts show as badges in the navigation. Members can
  turn on **push reminders** on their phone (account page): every morning at 9:00 (Paris time)
  borrowers hear about overdue and due-tomorrow pieces, choreographers about pieces they lent that
  have not come back, keepers about overdue loans. On iPhone, the app must be installed first.
- **Printable QR labels** — for every unit, the units not printed yet (a keeper confirms once a sheet
  is printed), one unit, or the units holding a selection or a show list.

### Roles

| Role            | Can                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `DANCER`        | Browse the gallery, look pieces up with the scanner, see their own loans and whom to return them to                    |
| `REPAIRER`      | See only the pieces to wash, repair or damaged (a to-do list on the home page), where they are, and mark them repaired |
| `CHOREOGRAPHER` | Also lend pieces to dancers, follow the loans they are the contact for, and mark pieces collected from a dancer        |
| `KEEPER`        | Has the container key: create/edit pieces and boxes, check in/out, store, print labels, edit the map                   |
| `ADMIN`         | Also manage members' roles, send password reset links, delete pieces and boxes                                         |
| `OWNER`         | Also appoint other owners. The first account created is the owner.                                                     |

A loan can name a **contact** (a choreographer). The dancer returns the piece to the contact, who
marks it _collected_; the keeper then stores it in the container, which closes the loan.

## Getting started

### Prerequisites

- Node.js 22 (`.nvmrc`; with Volta: `volta install node@22`) and npm 11 (`volta install npm@11`;
  npm 10 crashes on this dependency tree)
- Docker (local PostgreSQL)

### Setup

```bash
npm install                 # also runs svelte-kit sync and prisma generate
cp .env.example .env
docker compose up -d        # PostgreSQL on port 5433 (Tracster's database keeps 5432)
npm run db:migrate
npm run db:seed             # optional demo data
npm run dev                 # http://localhost:5173
```

Demo accounts (password `password123`): `alice@example.com` (owner), `karim@example.com` (keeper),
`chloe@example.com` (choreographer), `remi@example.com` (repairer), `lea@example.com` (dancer).

### Testing on a phone

The camera only works on secure pages. `npm run dev:phone` serves the app over HTTPS on your local
network with a self-signed certificate and prints a QR code: scan it with the phone (same Wi-Fi) and
accept the certificate warning once. Under WSL 2 the phone cannot reach WSL directly: enable
mirrored networking in `C:\Users\<you>\.wslconfig` (`[wsl2]` / `networkingMode=mirrored`, then
`wsl --shutdown`) and allow the port into WSL once, in an admin PowerShell:

```powershell
New-NetFirewallHyperVRule -Name "Tracostume dev" -DisplayName "Tracostume dev" -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol TCP -LocalPorts 5173
```

To install the app, open the site in Chrome (Android) and choose **Install app**, or in Safari (iOS)
choose **Share → Add to Home Screen**.

### Scripts

| Script                             | Does                                                        |
| ---------------------------------- | ----------------------------------------------------------- |
| `npm run dev` / `dev:phone`        | Development server (HTTP / HTTPS on the network)            |
| `npm run check`                    | Type checking (app and service worker)                      |
| `npm run lint` / `format`          | Prettier and ESLint                                         |
| `npm test`                         | Unit tests (Vitest)                                         |
| `npm run build` / `start`          | Production build / server (`build/`)                        |
| `npm run db:migrate` / `db:deploy` | Create and apply migrations (dev) / apply them (production) |
| `npm run db:seed` / `db:studio`    | Demo data / Prisma Studio                                   |

## Deployment (VPS, tailnet only)

Production runs on the VPS with Docker Compose (`deploy/`): PostgreSQL, the app, and its own
Tailscale node, so the site lives at `https://tracostume.<tailnet>.ts.net` and is reachable only
from the tailnet (Funnel off; the app port is published on `127.0.0.1:3002` for local checks only).
Photos and the search model are kept in Docker volumes; no bucket is needed.

1. `cp deploy/.env.example deploy/.env`, set `POSTGRES_PASSWORD` (`openssl rand -hex 24`) and
   `TS_AUTHKEY` (a one-off, pre-approved key from the Tailscale admin console; it is used once,
   the node identity then lives in the `ts-state` volume).
2. `deploy/deploy.sh` builds the images, applies migrations and (re)starts everything.
3. Open the site from a tailnet device and register: the first account is the owner.

One-off scripts run in the tools image against production, with `data/import/` mounted read-only:

```bash
deploy/deploy.sh tools npx tsx scripts/import-drive.ts
deploy/deploy.sh tools npx tsx scripts/enrich-tags.ts
deploy/deploy.sh backup     # pg_dump into deploy/backups/
```

## Deployment (Railway)

1. Create a PostgreSQL database and a Storage Bucket, and add the bucket's AWS SDK variable preset
   to the service (see `.env.example`).
2. Variables: `DATABASE_URL`, `PUBLIC_APP_NAME`, `BODY_SIZE_LIMIT=10M`, optionally
   `REGISTERING_PASSWORD` (a password new members must know to register).
3. Build command `npm run build`; start command `npm run db:deploy && npm start`.

The site URL is taken from the request and assumed to be HTTPS, which is what Railway provides.
Print QR labels from the production site: they contain its address.

Push reminders need no setup: the server creates its Web Push keys on first use and stores them in
the database. Run a single instance of the service (reminders and sign-in limits are kept in that
process).

### Forgotten passwords and sign-in limits

An admin creates a one-time reset link from the **Members** page and sends it (copy or text
message); it expires after 2 days. After 5 failed sign-ins, an email is blocked for 15 minutes.

## Checks

There is no CI: run `npm run check`, `npm run lint` and `npm test` before merging. After a schema
change, check that the migrations match it (against the dev database):

```bash
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

`scripts/smoke.mjs` signs in, opens the main pages on a phone-sized screen and saves screenshots,
against a running dev server with the demo data (`npm install --no-save playwright` first).

## License

[MIT](LICENSE)
