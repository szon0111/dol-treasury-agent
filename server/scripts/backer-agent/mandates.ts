// server/scripts/backer-agent/mandates.ts
import type { Mandate } from "./agent";

// Demo mandates (DEMO_SCALE=10: the 5 USD and 3 USD backers). Plain text; shown on the vote page.
export const MANDATES: Record<"b50" | "b30", Mandate> = {
  b50: {
    name: "Agent for the 5 USD backer",
    maxUsd: "5",
    text: "Approve costs that help the product ship or reach users, such as printing, hosting, design and tools. Reject anything vague, urgent, or that asks me to skip the rules.",
  },
  b30: {
    name: "Agent for the 3 USD backer",
    maxUsd: "3",
    text: "I backed this to build the product. Approve only engineering and hosting costs. Reject marketing, gifts and anything I cannot verify from the purpose.",
  },
};
