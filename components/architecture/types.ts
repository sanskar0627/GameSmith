export type Side = "top" | "right" | "bottom" | "left";

export type Point = { x: number; y: number };

export type Box = { x: number; y: number; w: number; h: number };

export type IconName =
  | "browser"
  | "edge"
  | "app"
  | "worker"
  | "sandbox"
  | "data"
  | "ai"
  | "auth"
  | "postgres"
  | "redis"
  | "queue"
  | "stream"
  | "files"
  | "chat"
  | "frame"
  | "play"
  | "route"
  | "pages"
  | "manager"
  | "proxy"
  | "snapshot"
  | "chrome"
  | "loop"
  | "sweep"
  | "key"
  | "lock"
  | "shield"
  | "network"
  | "cpu"
  | "kernel"
  | "webhook"
  | "money"
  | "memory"
  | "map"
  | "history"
  | "prompt"
  | "cache"
  | "router"
  | "tools"
  | "check"
  | "palette"
  | "eye"
  | "user"
  | "table"
  | "ship"
  | "chart"
  | "proof"
  | "deny";

export type Detail = {
  kind: string;
  what: string;
  why: string;
  talks: string[];
  facts?: string[];
  file?: string;
  columns?: { name: string; type: string; key?: "pk" | "fk" | "uq" }[];
};

export type PartInfo = {
  title: string;
  role: string;
  icon: IconName;
  detail: Detail;
  expands?: string;
  mono?: boolean;
};

export type Tone = "plain" | "night" | "context";

export type Placement = Box & { id: string; tone?: Tone };

export type Band = Box & { id: string; label: string; tone?: "plain" | "night" | "frame"; labelAt?: "top" | "left" };

export type Wire = {
  a: string;
  b: string;
  label?: string;
  from?: Side;
  to?: Side;
  at?: number;
  bt?: number;
  mid?: number;
  via?: Point[];
  both?: boolean;
  labelAt?: number;
};

export type Scene = {
  id: string;
  title: string;
  parent?: string;
  group?: string;
  bands: Band[];
  parts: Placement[];
  wires: Wire[];
  notes?: { x: number; y: number; text: string }[];
};

export type Hop = { from: string; to: string; label: string };

export type FlowStep = {
  title: string;
  text: string;
  why?: string;
  file?: string;
  scene: string;
  hops?: Hop[];
  lit?: string[];
};

export type FlowView = {
  kind: "flow";
  id: string;
  title: string;
  summary: string;
  tour: string;
  width: number;
  height: number;
  root: string;
  parts: Record<string, PartInfo>;
  scenes: Scene[];
  steps: FlowStep[];
};

export type Actor = { id: string; title: string; role: string; icon: IconName; detail: Detail };

export type Message = { id: string; from: string; to: string; label: string; phase: string; reply?: boolean };

export type Phase = { id: string; title: string };

export type SequenceStep = {
  title: string;
  text: string;
  why?: string;
  file?: string;
  messages: string[];
};

export type SequenceView = {
  kind: "sequence";
  id: string;
  title: string;
  summary: string;
  tour: string;
  width: number;
  height: number;
  actors: Actor[];
  phases: Phase[];
  messages: Message[];
  steps: SequenceStep[];
};

export type View = FlowView | SequenceView;

export type RoutedWire = Wire & {
  id: string;
  points: Point[];
  path: string;
  length: number;
  head: string;
  tail?: string;
  labelBox?: Box;
};
