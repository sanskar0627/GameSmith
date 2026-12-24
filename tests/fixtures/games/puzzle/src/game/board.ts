/**
 * Crate Courier rules: a pure Sokoban board with undo. No rendering here.
 */
export type Cell = "wall" | "floor" | "pad";
export type Pos = { x: number; y: number };
export type State = { player: Pos; crates: Pos[] };
export type Move = { dx: number; dy: number };
export type MoveResult = { moved: boolean; pushed: number | null };

export const LEVELS: string[][] = [
  ["#######", "#.....#", "#.@$..#", "#...o.#", "#.....#", "#######"],
  ["########", "#..o...#", "#.$##..#", "#.@.$o.#", "#......#", "########"],
  ["#########", "#...#...#", "#.$.o.$.#", "#.#.@.#.#", "#.o.$.o.#", "#...$...#", "#...o...#", "#########"],
];

export class Board {
  readonly cells: Cell[][];
  readonly width: number;
  readonly height: number;
  state: State;
  private history: State[] = [];
  moves = 0;

  constructor(map: string[]) {
    this.height = map.length;
    this.width = Math.max(...map.map((r) => r.length));
    let player: Pos = { x: 1, y: 1 };
    const crates: Pos[] = [];
    this.cells = map.map((row, y) =>
      [...row.padEnd(this.width, "#")].map((ch, x): Cell => {
        if (ch === "@") player = { x, y };
        if (ch === "$") crates.push({ x, y });
        if (ch === "#") return "wall";
        return ch === "o" ? "pad" : "floor";
      }),
    );
    this.state = { player, crates };
  }

  cell(x: number, y: number): Cell {
    return this.cells[y]?.[x] ?? "wall";
  }

  crateAt(x: number, y: number): number {
    return this.state.crates.findIndex((c) => c.x === x && c.y === y);
  }

  move({ dx, dy }: Move): MoveResult {
    const { player } = this.state;
    const nx = player.x + dx;
    const ny = player.y + dy;
    if (this.cell(nx, ny) === "wall") return { moved: false, pushed: null };
    const crate = this.crateAt(nx, ny);
    if (crate >= 0) {
      const bx = nx + dx;
      const by = ny + dy;
      if (this.cell(bx, by) === "wall" || this.crateAt(bx, by) >= 0) return { moved: false, pushed: null };
      this.history.push(structuredClone(this.state));
      this.state.crates[crate] = { x: bx, y: by };
      this.state.player = { x: nx, y: ny };
      this.moves++;
      return { moved: true, pushed: crate };
    }
    this.history.push(structuredClone(this.state));
    this.state.player = { x: nx, y: ny };
    this.moves++;
    return { moved: true, pushed: null };
  }

  undo(): boolean {
    const prev = this.history.pop();
    if (!prev) return false;
    this.state = prev;
    this.moves = Math.max(0, this.moves - 1);
    return true;
  }

  solved(): boolean {
    return this.state.crates.every((c) => this.cell(c.x, c.y) === "pad");
  }

  onPad(i: number): boolean {
    const c = this.state.crates[i]!;
    return this.cell(c.x, c.y) === "pad";
  }
}
