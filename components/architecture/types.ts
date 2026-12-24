export type Side = "top" | "right" | "bottom" | "left";

export type Point = { x: number; y: number };

export type NodeKind = "client" | "service" | "worker" | "store" | "external" | "container" | "step" | "table";

export type TableColumn = { name: string; type: string; key?: "pk" | "fk" | "uq" };

export type BoardNode = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines?: string[];
  kind: NodeKind;
  about: string;
  facts?: string[];
  file?: string;
  planned?: boolean;
  columns?: TableColumn[];
};

export type BoardZone = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  tone?: "plain" | "night" | "ember";
  dashed?: boolean;
};

export type Anchor = [id: string, side: Side, position?: number];

export type BoardEdge = {
  id: string;
  from: Anchor;
  to: Anchor;
  label?: string;
  quiet?: boolean;
  pull?: number;
  via?: Point[];
  labelAt?: number;
};

export type Board = {
  id: string;
  title: string;
  summary: string;
  width: number;
  height: number;
  nodes: BoardNode[];
  zones?: BoardZone[];
  edges: BoardEdge[];
};

export type Hop = {
  edge: string;
  label?: string;
  back?: boolean;
  together?: boolean;
  restAt?: number;
};

export type StoryStep = {
  title: string;
  text: string;
  moves?: string[];
  why?: string;
  file?: string;
  hops?: Hop[];
  active?: string[];
  focus?: "all" | string[];
  planned?: boolean;
};

export type Story = {
  id: string;
  title: string;
  board: string;
  steps: StoryStep[];
};

export type RoutedEdge = BoardEdge & {
  points: Point[];
  path: string;
  head: string;
  labelPoint: Point;
  length: number;
};
