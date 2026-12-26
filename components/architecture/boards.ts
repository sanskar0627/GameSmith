import type { Board } from "./board";
import { BRAINS } from "./brains";
import { DATA } from "./data";
import { LIFE } from "./life";
import { SAFETY } from "./safety";
import { SHIP } from "./ship";
import { SYSTEM } from "./system";

export const BOARDS: Board[] = [SYSTEM, BRAINS, LIFE, SAFETY, DATA, SHIP];
