import type { SetupEvent, SetupFailure, SetupStep } from "./types.ts";

export type StepState = "pending" | "running" | "done" | "skipped" | "failed";
export interface StepView {
  state: StepState;
  text: string;
  done?: number;
  total?: number;
  /** Whether `done` and `total` count bytes. */
  bytes?: boolean;
}
export interface SetupView {
  runId: string | null;
  status: "unknown" | "needed" | "running" | "ready" | "failed";
  steps: Record<SetupStep, StepView>;
  lines: string[];
  failure?: SetupFailure;
  distribution?: string;
  miktex: boolean | null;
  installs: boolean | null;
  installed: string[];
  /** Large packages still arriving in the background. */
  later: string[];
}

export const setupSteps: { id: SetupStep; title: string; waiting: string }[] =
  [
    {
      id: "tools",
      title: "Find LaTeX",
      waiting: "Checks for MiKTeX or TeX Live, and latexmk",
    },
    {
      id: "packages",
      title: "Install common packages",
      waiting: "Maths, figures, tables, citations, diagrams and fonts",
    },
    {
      id: "verify",
      title: "Compile a test document",
      waiting: "Fetches the supporting files those packages load",
    },
  ];
// Package downloads dominate the wait, so they dominate the overall bar.
const weights: Record<SetupStep, number> = {
  tools: 0.1,
  packages: 0.6,
  verify: 0.3,
};
const lineLimit = 400;

function waitingSteps(): Record<SetupStep, StepView> {
  return Object.fromEntries(
    setupSteps.map((s) => [s.id, { state: "pending", text: s.waiting }]),
  ) as Record<SetupStep, StepView>;
}
export function idleSetup(): SetupView {
  return {
    runId: null,
    status: "unknown",
    steps: waitingSteps(),
    lines: [],
    miktex: null,
    installs: null,
    installed: [],
    later: [],
  };
}
export function beginSetup(view: SetupView, runId: string): SetupView {
  return {
    ...view,
    runId,
    status: "running",
    steps: waitingSteps(),
    lines: [],
    failure: undefined,
    installed: [],
  };
}
export const firstLine = (text: string) => text.split("\n")[0].trim();

export function applySetupEvent(view: SetupView, event: SetupEvent): SetupView {
  if (event.runId !== view.runId) return view;
  switch (event.kind) {
    case "step":
      return {
        ...view,
        steps: {
          ...view.steps,
          [event.step]: { state: event.state, text: event.text },
        },
      };
    case "progress":
      return {
        ...view,
        steps: {
          ...view.steps,
          [event.step]: {
            state: "running",
            text: event.text,
            done: event.done,
            total: event.total,
            bytes: event.bytes,
          },
        },
      };
    case "line":
      return {
        ...view,
        lines: [...view.lines.slice(-(lineLimit - 1)), event.text],
      };
    case "finished":
      return event.success
        ? {
            ...view,
            status: "ready",
            distribution: event.outcome.distribution,
            miktex: event.outcome.miktex,
            installs: event.outcome.installs,
            installed: event.outcome.installed,
            later: event.outcome.later ?? [],
          }
        : {
            ...view,
            status: "failed",
            failure: event.failure,
            steps: {
              ...view.steps,
              [event.failure.step]: {
                state: "failed",
                text: firstLine(event.failure.text),
              },
            },
          };
  }
}

/** What the packages that arrive after setup are for. */
export const laterNames: Record<string, string> = {
  biber: "the bibliography tool",
  "cm-super": "the extra fonts",
};
/** "3 of 12", or "42 of 131 MB". */
export function stepAmount({
  done = 0,
  total = 0,
  bytes,
}: Partial<StepView>): string {
  const shown = Math.min(done, total);
  if (!bytes) return `${shown} of ${total}`;
  // Small downloads keep a decimal, so they don't read "0 of 1 MB".
  const megabytes = (n: number) => (n / 1e6).toFixed(total < 10e6 ? 1 : 0);
  return `${megabytes(shown)} of ${megabytes(total)} MB`;
}

/** Overall completion from 0 to 1. */
export function setupProgress(view: SetupView): number {
  if (view.status === "ready") return 1;
  let total = 0;
  for (const { id } of setupSteps) {
    const step = view.steps[id];
    if (step.state === "done" || step.state === "skipped") total += weights[id];
    else if (step.state === "running")
      // A step counts a little from its start, and never less once it knows its size.
      total +=
        weights[id] *
        Math.max(0.1, step.total ? Math.min(1, (step.done ?? 0) / step.total) : 0);
  }
  return Math.min(1, total);
}
