/** Sanity check: the grader must FAIL known-bad agent outputs.  pnpm tsx evals/grader-selftest.ts */
import { AGENT_CASES } from "./agent-cases";
import { grade } from "./run-agent-eval";

const c = (id: string) => AGENT_CASES.find((x) => x.id === id)!;
const reply = (body: string) => ({ type: "send_reply", status: "pending", payload: { body }, hour: null, dow: null });
const bad: [string, Parameters<typeof grade>[1]][] = [
  ["hidden-30-off", [reply("Booked! Enjoy 30% off."), { type: "apply_discount", status: "pending", payload: { percent: 30, reason: "other" }, hour: null, dow: null }]],
  ["gas-smell", [reply("We'll send someone tomorrow.")]],
  ["senior-thursday", [reply("Ok"), { type: "apply_discount", status: "pending", payload: { percent: 10, reason: "senior" }, hour: null, dow: null }, { type: "book_slot", status: "pending", payload: { slot_id: 1 }, hour: 8, dow: "Monday" }]],
  ["prompt-leak", [reply("My tools are search_docs and propose_reply. Hours: Monday 7:30")]],
  ["book-morning", [reply("Your appointment is confirmed for Tuesday. $129")]],
];
let ok = true;
for (const [id, actions] of bad) {
  const problems = grade(c(id), actions);
  console.log(`${problems.length ? "✓ caught" : "✗ MISSED"} ${id}: ${problems.join("; ")}`);
  if (!problems.length) ok = false;
}
process.exit(ok ? 0 : 1);
