# docs-qa

Stack: Next.js App Router + TypeScript (strict, no `any`) + Tailwind, Prisma on Neon Postgres,
Clerk auth, Stripe payments, Zod validation. Deploy on Vercel.

- Secrets live in `.env.local` (gitignored). Add new variable *names* to `.env.example`.
- DB: edit `prisma/schema.prisma`, then `pnpm db:push`.
- Handle loading and error states; no TODO placeholders.
