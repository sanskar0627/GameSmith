/**
 * Shapes for the /architecture explorer. Boards are plain data (nodes,
 * zones, edges on a fixed canvas); stories walk a board step by step.
 * Everything here is serializable so the server page can build boards
 * (the data model board is read from the Drizzle schema) and hand them to
 * the client explorer as props.
 */

export type Side = "top" | "right" | "bottom" | "left";

export type Point = { x: number; y: number };

/** What a box is. Drives the small pixel tag and the outline style. */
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
  /** One or two sentences: what this part does and why it exists. */
  about: string;
  /** Short, checkable facts from the code. */
  facts?: string[];
  /** Where to read the code. */
  file?: string;
  /** Not built yet: drawn dashed with a "planned" tag. */
  planned?: boolean;
  /** Table nodes on the data model board. */
  columns?: TableColumn[];
};

export type BoardZone = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  /** "night" zones are drawn as a dark, recessed region (trust boundary). */
  tone?: "plain" | "night" | "ember";
  dashed?: boolean;
};

/** [node or zone id, side, position along that side (0..1, default 0.5)] */
export type Anchor = [id: string, side: Side, position?: number];

export type BoardEdge = {
  id: string;
  from: Anchor;
  to: Anchor;
  label?: string;
  /** Drawn only while a story uses it. */
  quiet?: boolean;
  /** Distance the line travels straight out of each anchor before turning. */
  pull?: number;
  /** Extra corner points for hand routing around boxes. */
  via?: Point[];
  /** Where the label sits along the line (0..1, default 0.5). */
  labelAt?: number;
};

export type Board = {
  id: string;
  /** Tab label. */
  title: string;
  /** One line under the tab, for the page and screen readers. */
  summary: string;
  width: number;
  height: number;
  nodes: BoardNode[];
  zones?: BoardZone[];
  edges: BoardEdge[];
};

/** One packet trip along an edge. `together` starts with the previous hop. */
export type Hop = {
  edge: string;
  label?: string;
  back?: boolean;
  together?: boolean;
  /** Where the packet rests along its edge (0..1) when paused, if the middle would put its tag on a box. */
  restAt?: number;
};

export type StoryStep = {
  title: string;
  text: string;
  /** Numbered beats, matching the packet trips. */
  moves?: string[];
  why?: string;
  file?: string;
  hops?: Hop[];
  /** Extra nodes to light without a packet. */
  active?: string[];
  /** Camera target on small screens. Defaults to the lit nodes. */
  focus?: "all" | string[];
  /** This step describes something not built yet. */
  planned?: boolean;
};

export type Story = {
  id: string;
  title: string;
  board: string;
  steps: StoryStep[];
};

/** An edge with its route resolved. */
export type RoutedEdge = BoardEdge & {
  points: Point[];
  path: string;
  head: string;
  labelPoint: Point;
  length: number;
};
