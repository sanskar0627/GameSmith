export type GameStatus = "draft" | "building" | "ready" | "error";

export type GameVisibility = "private" | "link" | "public";

export type GameSummary = {
  id: string;
  title: string;
  status: GameStatus;
  updatedAt: string;
  thumbnailUrl?: string | null;
};

export type GameCard = GameSummary & {
  pitch: string;
  genre: string;
  version: number;
  createdAt: string;
  visibility: GameVisibility;
  coverSeed: number;
};

export type GameVersion = {
  version: number;
  label: string;
  prompt: string;
  createdAt: string;
  status: "ready" | "error";
  filesChanged: number;
  restorable: boolean;
};

export type GameFile = {
  path: string;
  language: "ts" | "html" | "json" | "md" | "css";
  content: string;
};
