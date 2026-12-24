import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream, wrapLanguageModel, type LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import type { EvalBrief, EvalPrompt } from "./suite";

export type Chunk = LanguageModelV4StreamPart;
export type Script = Chunk[][];
export type Cassette = { version: 1; model: string; recordedAt: string; turns: Script[] };

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
});

export const textChunks = (id: string, value: string): Chunk[] => [
  { type: "text-start", id },
  { type: "text-delta", id, delta: value },
  { type: "text-end", id },
];

export const toolCall = (toolCallId: string, toolName: string, input: unknown): Chunk => ({ type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) });

export const finishChunk = (reason: "stop" | "tool-calls", input = 1200, output = 180): Chunk => ({ type: "finish", finishReason: { unified: reason, raw: undefined }, usage: usage(input, output) });

export function scriptedModel(steps: Script): { model: LanguageModel; calls: () => number } {
  let call = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const chunks = steps[Math.min(call, steps.length - 1)]!;
      call++;
      return { stream: simulateReadableStream<Chunk>({ chunks, chunkDelayInMs: null, initialDelayInMs: null }) };
    },
  });
  return { model, calls: () => call };
}

export function briefTurn(brief: EvalBrief): Script {
  return [[...textChunks("b0", "Here is the plan for your game."), toolCall("brief", "propose_brief", { brief }), finishChunk("tool-calls")]];
}

const field = (source: string, name: string) => new RegExp(`^(\\s*)${name}: "([^"]*)",`, "m").exec(source);

export function themeEdits(themeSource: string, title: string, accent?: string): { find: string; replace: string }[] {
  const edits: { find: string; replace: string }[] = [];
  const id = field(themeSource, "id");
  const name = field(themeSource, "title");
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (id) edits.push({ find: id[0], replace: `${id[1]}id: "${slug}",` });
  if (name) edits.push({ find: name[0], replace: `${name[1]}title: "${title.replace(/"/g, "'")}",` });
  const color = accent ? /accent: "#[0-9a-fA-F]{6}"/.exec(themeSource) : null;
  if (color && accent) edits.push({ find: color[0], replace: `accent: "${accent}"` });
  return edits;
}

export function templateBuildTurn(themeSource: string, replay: { title: string; accent?: string }): Script {
  const edits = themeEdits(themeSource, replay.title, replay.accent);
  return [
    [toolCall("s1", "search_assets", { query: "character", animated: true, limit: 5 }), finishChunk("tool-calls")],
    [...textChunks("t1", `Re-theming the template as ${replay.title}.`), toolCall("e1", "edit_file", { path: "src/game/theme.ts", edits }), finishChunk("tool-calls")],
    [toolCall("c1", "checkpoint", { label: replay.title }), finishChunk("tool-calls")],
    [...textChunks("t2", `${replay.title} is ready. Try it on your phone.`), finishChunk("stop", 1200, 40)],
  ];
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
}

export function fixtureFiles(root: string, fixture: string): { path: string; content: string }[] {
  const dir = join(root, fixture);
  return walk(dir).map((f) => ({ path: relative(dir, f), content: readFileSync(f, "utf8") }));
}

export function fixtureBuildTurn(files: { path: string; content: string }[], label: string): Script {
  return [
    [...textChunks("t1", "Writing the game."), ...files.map((f, i) => toolCall(`w${i}`, "write_file", { path: f.path, content: f.content })), finishChunk("tool-calls", 1500, 2500)],
    [toolCall("c1", "checkpoint", { label }), finishChunk("tool-calls")],
    [...textChunks("t2", "Built it. Have a go."), finishChunk("stop", 1200, 30)],
  ];
}

export function replayTurns(prompt: EvalPrompt, sources: { theme: (template: string) => string | null; fixtures: string; cassette: (name: string) => Cassette }): Script[] {
  const replay = prompt.replay;
  if (!replay || !prompt.brief) throw new Error(`${prompt.id} has no replay`);
  if (replay.kind === "cassette") return sources.cassette(replay.cassette).turns;
  const first = briefTurn(prompt.brief);
  if (replay.kind === "template") {
    const theme = sources.theme(prompt.template!);
    if (!theme) throw new Error(`${prompt.id}: template ${prompt.template} has no theme.ts`);
    return [first, templateBuildTurn(theme, replay)];
  }
  return [first, fixtureBuildTurn(fixtureFiles(sources.fixtures, replay.fixture), prompt.brief.title)];
}

export function recordingModel(model: LanguageModel, onStep: (step: Chunk[]) => void): LanguageModel {
  return wrapLanguageModel({
    model: model as LanguageModelV4,
    middleware: {
      wrapStream: async ({ doStream }) => {
        const result = await doStream();
        const step: Chunk[] = [];
        const recorder = new TransformStream<Chunk, Chunk>({
          transform(chunk, controller) {
            if (chunk.type !== "raw" && chunk.type !== "response-metadata" && chunk.type !== "stream-start") step.push(chunk);
            controller.enqueue(chunk);
          },
          flush() {
            onStep(step);
          },
        });
        return { ...result, stream: result.stream.pipeThrough(recorder) };
      },
    },
  });
}

export function cassetteFrom(turns: Script[], model: string, at = new Date()): Cassette {
  return { version: 1, model, recordedAt: at.toISOString(), turns };
}
