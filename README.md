<div align="center">
<img width="150" height="150" alt="calsync-logo" src="https://github.com/user-attachments/assets/a3b94e95-6c43-448d-867a-b6d638a175a1" />
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0B4F4A"/>
      <stop offset="1" stop-color="#0E7770"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="#F6F0E6"/>
  <rect x="42" y="42" width="428" height="428" rx="96" fill="url(#bg)"/>
  <path d="M338 151c-24-25-58-40-96-40-73 0-132 59-132 132s59 132 132 132c38 0 72-15 96-40" fill="none" stroke="#F6F0E6" stroke-width="42" stroke-linecap="round"/>
  <path d="M346 151h-52M346 151v52M174 361h52M174 361v-52" fill="none" stroke="#F6F0E6" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="344" cy="151" r="15" fill="#E5B96A"/>
  <circle cx="168" cy="361" r="15" fill="#E5B96A"/>
</svg>

  <h1>CalSync</h1>

  <p>
    <strong>Keep the week moving.</strong><br />
    A calm scheduling workspace for practitioners, and an effortless self-serve
    booking page for their clients.
  </p>

  <p>
    <img src="https://github.com/MOHAMED-EL-HADDIOUI/Calsync-Scheduler/actions/workflows/ci.yml/badge.svg" alt="CI status" />
    <img src="https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white" alt="React 19" />
    <img src="https://img.shields.io/badge/tRPC-typed_API-2596be?logo=trpc&logoColor=white" alt="tRPC" />
    <img src="https://img.shields.io/badge/MySQL-8.4-4479a1?logo=mysql&logoColor=white" alt="MySQL 8.4" />
    <img src="https://img.shields.io/badge/Electron-desktop-47848f?logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/license-MIT-d5b67f" alt="MIT license" />
  </p>
</div>

---

## ✨ What is CalSync?

CalSync is a full-stack appointment scheduling and public booking application. It pairs a **private scheduling workspace** — weekly calendar, recurring series, reminders — with a **shareable booking page** where clients book, reschedule, or cancel on their own. No account needed on the client side: every confirmation carries a secure, one-time management link.

The whole experience follows the **"Quiet Operations"** design language: a cream workspace, forest structure, coral attention signals, and sand accents — scheduling software that whispers instead of shouts.

## 🧭 Highlights

- 🗓️ **Scheduling workspace** — week at a glance, appointments and recurring series with instance- or series-scoped edits
- 🔗 **Public booking by slug** — one link, zero friction; clients manage their own appointments through expiring one-time tokens
- 🔄 **Calendar sync** — Google & Outlook over OAuth, iCloud over CalDAV; checkpoint-based incremental sync driven by a durable MySQL job queue with leases, backoff, and recovery
- 🔔 **Notifications that actually arrive** — email/SMS confirmations, reminder scheduler, in-app inbox, and browser web push
- 🤖 **AI, review-first** — the model proposes appointment types, availability, or events; **nothing is saved until you apply the proposal yourself**
- 🔐 **Secure by design** — CSRF-checked mutations, HMAC-signed OAuth state, tokens encrypted at rest, hashed booking links, strict CSP, per-route rate limits
- 🖥️ **Desktop shell** — an Electron wrapper that ships CalSync as a native app

## 🏗️ Tech Stack

| Layer | Technology |
| :-- | :-- |
| **Client** | React 19 · TypeScript · Tailwind 4 · shadcn/Radix · wouter · TanStack Query + tRPC |
| **Server** | Express · tRPC · zod validation |
| **Database** | MySQL 8.4 · Drizzle ORM |
| **Desktop** | Electron |
| **Tooling** | pnpm 10 · Vitest · GitHub Actions · Prettier |

## 🚀 Getting Started

```bash
# 1. Install dependencies
pnpm install

# 2. Configure your environment
cp .env.example .env   # fill in DATABASE_URL, secrets, and integrations

# 3. (Optional) Run a local MySQL 8.4 via Docker
docker compose -f docker-compose.staging.yml up -d

# 4. Create the database schema
pnpm db:push

# 5. Start the app (API + Vite on http://localhost:3000)
pnpm dev
```

### Scripts

| Command | What it does |
| :-- | :-- |
| `pnpm dev` | Full dev server — tRPC API + Vite middleware |
| `pnpm check` | Type-check (`tsc --noEmit`) |
| `pnpm test` | Server test suite (Vitest, no database required) |
| `pnpm build` | Client bundle + server bundle (`dist/`) |
| `pnpm verify` | `check` + `test` + `build` — the same gate CI runs |
| `pnpm start` | Run the production build (`node dist/index.js`) |

Deeper architecture, environment variables, and conventions live in [CLAUDE.md](./CLAUDE.md).

## 🎨 Design System — *Quiet Operations*

| Token | Color | Role |
| :-- | :-- | :-- |
| Forest | `#0B4F4A` | Structure, primary actions |
| Cream | `#F6F0E6` | Paper surfaces, workspace background |
| Coral | `#EC765D` | Attention signals |
| Sand | `#D5B67F` | Accents and highlights |
| Slate | `#26353B` | Reading color |

Type: **Manrope** for the interface, **DM Serif** for editorial accents.

## 🤝 Contributing

Issues and pull requests are welcome. Before pushing, run the full gate: `pnpm verify`.

## 👤 Author

**Mohamed El Haddioui**

<table>
  <tr>
    <td align="center"><a href="https://mohamedelhaddioui.netlify.app/">🌐 Portfolio</a></td>
    <td align="center"><a href="https://github.com/MOHAMED-EL-HADDIOUI">💻 GitHub</a></td>
    <td align="center"><a href="https://www.linkedin.com/in/mohamed-el-haddioui-ba8ba8170/">💼 LinkedIn</a></td>
    <td align="center"><a href="mailto:mohamedelhaddiouioffcile@gmail.com">📫 Email</a></td>
  </tr>
</table>

## 📄 License

Released under the [MIT License](https://opensource.org/license/mit).

---

<div align="center">
  <sub>Built with ☕ and a quiet week.</sub>
</div>
