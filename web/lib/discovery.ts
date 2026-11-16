// Discovery content (vendor-neutral): the customer's goals and the questions an architect asks first.
export type Goal = { id: string; title: string; detail: string };

export const GOALS: Goal[] = [
  { id: "no-shows", title: "No-shows 18% to 12%", detail: "About $3.15M a year recovered" },
  { id: "answer", title: "Answer within 30 s", detail: "Peak is Monday 8 to 10 am" },
  { id: "automation", title: "60% without a human", detail: "Of scheduling calls" },
];

export const QUESTIONS: string[] = [
  "Which EHR, and who owns the schedule?",
  "What is the call volume, and when is the peak?",
  "Which BAAs are in place, and what must stay inside them?",
  "How are calls routed and staffed today?",
  "How will you measure success?",
  "Which channels do patients prefer?",
];
