/**
 * Reset the demo inbox + calendar (creates the agent tables if needed).
 *   pnpm seed:agent
 */
import { getPool } from "../src/lib/db";
import { resetDemo } from "../src/agent/seed";

resetDemo(getPool())
  .then(async ({ emails, slots }) => {
    console.log(`Seeded ${emails} emails and ${slots} slots.`);
    await getPool().end();
  })
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
