import { readFileSync } from "node:fs";
import type { ControllerDeployment, TeamSize } from "@autosoccer/contracts";

/** Slot = where one outfield shirt number (2–5, 2–7 or 2–11 by team size) stands: metres from own goal line, and lateral offset. */
export interface Slot {
  depth: number;
  lateral: number;
}

/** Everything the tactical controller template reads. Plain numbers only, so the source is deterministic. */
export interface ControllerParams {
  name: string;
  slots: Partial<Record<2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11, Slot>>;
  ballFollow: number;
  ballShift: number;
  attackPush: number;
  /** Slots deeper than this (m) only get half the attacking push. */
  pushDepth: number;
  pressLine: number;
  pressers: 1 | 2;
  sprint: boolean;
  shootRange: number;
  passSafety: number;
  directness: number;
  maxPassDistance: number;
  backPassAllowance: number;
  leadDistance: number;
  passArriveSpeed: number;
  dribbleSpace: number;
  keeperRelease: "short" | "long";
}

/** The fixed baseline used for Phase-1 integration (and as the fallback for unmapped configs). */
export const BASELINE_PARAMS: ControllerParams = {
  name: "baseline-2-1-1",
  slots: {
    2: { depth: 9, lateral: -5 },
    3: { depth: 9, lateral: 5 },
    4: { depth: 17, lateral: 0 },
    5: { depth: 27, lateral: 3 },
  },
  ballFollow: 0.3,
  ballShift: 0.4,
  attackPush: 4,
  pushDepth: 14,
  pressLine: 0,
  pressers: 1,
  sprint: true,
  shootRange: 15,
  passSafety: 1.2,
  directness: 0.5,
  maxPassDistance: 22,
  backPassAllowance: 4,
  leadDistance: 1.5,
  passArriveSpeed: 3,
  dribbleSpace: 3.5,
  keeperRelease: "short",
};

/** Controller 2.0, for requests without ball control. Frozen: those requests must keep their exact source. */
const TEMPLATE = readFileSync(new URL("./tactical.js", import.meta.url), "utf8");
/** Controller 3.0, written for the simulator's ball control (close control, turning, shielding). Frozen like 2.0. */
const TEMPLATE_CONTROL = readFileSync(new URL("./tactical-control.js", import.meta.url), "utf8");
/** Controller 3.1: 3.0 with a keeper that defends shots from any distance (requests with `controller: "3.1"`). */
const TEMPLATE_CONTROL_31 = readFileSync(new URL("./tactical-control-3.1.js", import.meta.url), "utf8");

/** A ball-control controller revision newer than 3.0, named by the request (`config.controller`). */
export type ControllerRevision = "3.1";

/** Renders the controller source for a param set. Same params ⇒ byte-identical source. */
export function renderTacticalController(
  params: ControllerParams,
  ballControl = false,
  revision?: ControllerRevision,
): string {
  const template = !ballControl ? TEMPLATE : revision === "3.1" ? TEMPLATE_CONTROL_31 : TEMPLATE_CONTROL;
  return template.replace("__PARAMS__", JSON.stringify(params));
}

export type ParamsResolver = (
  deployment: Extract<ControllerDeployment, { kind: "tactical" }>,
  size?: TeamSize,
) => ControllerParams;

export class UnsupportedDeploymentError extends Error {}

/**
 * Resolves a deployment to controller source. Tactical configs are mapped by `resolve`
 * (the tactics module supplies the schema-aware mapping); scripted artifacts need an
 * artifact store, which is not part of the MVP.
 */
export function controllerSource(
  deployment: ControllerDeployment,
  resolve: ParamsResolver = () => BASELINE_PARAMS,
  size: TeamSize = 5,
  ballControl = false,
  revision?: ControllerRevision,
): string {
  if (deployment.kind === "tactical") return renderTacticalController(resolve(deployment, size), ballControl, revision);
  throw new UnsupportedDeploymentError(
    `scripted deployments (sdk ${deployment.sdkVersion}, artifact ${deployment.artifactId}) are not executable yet`,
  );
}
