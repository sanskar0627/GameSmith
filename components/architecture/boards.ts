import type { Board } from "./board";
import { BRAINS } from "./brains";
import { LIFE } from "./life";
import { SHIP } from "./ship";
import { SYSTEM } from "./system";

export const BOARDS: Board[] = [SYSTEM, BRAINS, LIFE, SHIP];
