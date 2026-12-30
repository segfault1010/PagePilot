import type { CategoryReport, Finding, Report } from "@pagepilot/contracts";

const topProblems: Finding[] = [
  {
    category: "ctaEffectiveness", severity: "high", title: "The main button hides the next step",
    evidence: "“Continue” opens a trial signup form without mentioning the trial.",
    recommendation: "Rename the button “Start a free trial” and explain when billing starts.",
    basis: "inferred", signalIds: [],
  },
  {
    category: "copy", severity: "medium", title: "The headline leaves the audience guessing",
    evidence: "“Work faster together” could describe almost any collaboration tool.",
    recommendation: "Name the task and the audience. Try “Plan your design team’s week in one place.”",
    basis: "inferred", signalIds: [],
  },
  {
    category: "accessibility", severity: "medium", title: "The email field loses its label",
    evidence: "The email field uses placeholder text as its only instruction.",
    recommendation: "Add a visible “Work email” label linked to the input.",
    basis: "observed", signalIds: [],
  },
];

function category(key: CategoryReport["category"], score: number, explanation: string): CategoryReport {
  const findings = topProblems.filter((finding) => finding.category === key);
  return { category: key, score, confidence: "blended", explanation, severity: findings[0]?.severity ?? "low", findings };
}

// Fictional, intentionally labeled example. Never used as an API fallback.
export const sampleReport: Report = {
  source: {
    requestedUrl: "https://orbit.example/",
    finalUrl: "https://orbit.example/",
    analyzedAt: "2026-08-21T12:00:00.000Z",
    title: "Orbit — Team planning",
  },
  overallScore: 70,
  scoreConfidence: "blended",
  summary: "Orbit makes weekly planning easy to picture, but visitors have to guess what happens when they click Continue.",
  categories: [
    category("clarity", 86, "A product walkthrough explains how teams plan their week."),
    category("visualHierarchy", 78, "Section headings separate features from pricing."),
    category("ctaEffectiveness", 48, "The signup button leaves the commitment unclear."),
    category("copy", 59, "Generic benefits obscure the value for design teams."),
    category("accessibility", 64, "The signup form relies on disappearing placeholder text."),
    category("mobileUx", 82, "A viewport tag is present. Touch target sizes still need a device check."),
    category("trustCredibility", 73, "Named customer stories provide context for the product claims."),
  ],
  topProblems,
  quickWins: topProblems.map(({ category, recommendation }, index) => ({
    title: ["Clarify the trial offer", "Name the audience", "Label the email field"][index],
    detail: recommendation, category,
  })),
  detailedRecommendations: [{
    title: "Make the trial terms visible before signup",
    detail: "Place the trial length, card requirement and cancellation terms beside the primary button. Repeat them on the signup form.",
    category: "ctaEffectiveness",
  }],
  observedSignals: [{
    id: "title.present", category: "clarity", status: "pass", weight: 0.5,
    evidence: "The page title names Orbit and describes team planning.",
  }],
};
