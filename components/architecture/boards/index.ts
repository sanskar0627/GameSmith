import type { Board, Story } from "../types";

import { brainBoard, brainStories } from "./brain";
import { dataStories } from "./data";
import { runBoard, runStories } from "./run";
import { securityBoard, securityStories } from "./security";
import { systemBoard, systemStories } from "./system";

/**
 * Hand-drawn boards in tab order. The data model board comes last and is
 * built by the page from the Drizzle schema (see ../schema.ts).
 */
export const DRAWN_BOARDS: Board[] = [systemBoard, runBoard, brainBoard, securityBoard];

export const STORIES: Story[] = [...systemStories, ...runStories, ...brainStories, ...securityStories, ...dataStories];
