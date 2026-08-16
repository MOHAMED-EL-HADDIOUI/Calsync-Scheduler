# CalSync

CalSync is a full-stack appointment scheduling and public booking application. It combines a private scheduling workspace for practitioners with an anonymous self-serve booking flow for their clients, all wrapped in the "Quiet Operations" design language — a cream workspace with forest, coral, and sand accents.

## Features

- **Scheduling workspace** — weekly calendar with appointments and recurring series (instance- and series-scoped edits)
- **Public booking** — shareable booking page by slug; clients book, reschedule, or cancel through one-time management links
- **Calendar sync** — Google and Outlook via OAuth, iCloud via CalDAV, with incremental checkpoint-based sync and a durable job queue
- **Notifications** — email/SMS confirmations, reminders, in-app notifications, and browser web push
- **AI-assisted scheduling** — review-first proposals: the model suggests appointment types, availability, or events, and nothing is saved until you apply a reviewed proposal

## Tech Stack

| Layer | Technology |
| --- | --- |
| Client | React 19, TypeScript, Tailwind 4, shadcn/Radix, wouter, TanStack Query + tRPC |
| Server | Express, tRPC, zod validation |
| Database | MySQL with Drizzle ORM |
| Desktop | Electron wrapper (`electron/`) |
| Tooling | pnpm 10, Vitest, Prettier |

## Getting Started

```bash
pnpm install          # install dependencies
cp .env.example .env  # fill in your configuration
pnpm dev              # start the dev server (API + Vite)
pnpm db:push          # generate and run migrations (needs DATABASE_URL)
```

## Scripts

```bash
pnpm check    # type-check (tsc --noEmit)
pnpm test     # run server tests (Vitest)
pnpm build    # build client + server bundle
pnpm verify   # check + test + build (pre-release gate)
pnpm format   # format with Prettier
```

For architecture, environment variables, and conventions, see [CLAUDE.md](./CLAUDE.md).

## Author

**Mohamed El Haddioui**

- **Portfolio:** [mohamedelhaddioui.netlify.app](https://mohamedelhaddioui.netlify.app/)
- **GitHub:** [github.com/MOHAMED-EL-HADDIOUI](https://github.com/MOHAMED-EL-HADDIOUI)
- **Project repository:** [MOHAMED-EL-HADDIOUI/Calsync-Scheduler](https://github.com/MOHAMED-EL-HADDIOUI/Calsync-Scheduler)
- **LinkedIn:** [linkedin.com/in/mohamed-el-haddioui](https://www.linkedin.com/in/mohamed-el-haddioui-ba8ba8170/)
- **Email:** [mohamedelhaddiouioffcile@gmail.com](mailto:mohamedelhaddiouioffcile@gmail.com)

## License

MIT
