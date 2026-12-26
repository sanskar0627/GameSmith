"use client";

import { useEffect, useRef } from "react";

import type { Board, BoardNode } from "./board";

const SOURCE = "https://github.com/sanskar0627/GameSmith/blob/main/";

type Props = {
  board: Board;
  step: number;
  node: BoardNode | null;
  auto: boolean;
  onGo: (step: number) => void;
  onAuto: () => void;
  onCloseNode: () => void;
};

function Arrow({ back = false }: { back?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
      <path d={back ? "M16 10 H4 M9 5 L4 10 L9 15" : "M4 10 H16 M11 5 L16 10 L11 15"} />
    </svg>
  );
}

function PlayIcon({ playing }: { playing: boolean }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
      <path d={playing ? "M7 4 V16 M13 4 V16" : "M6 4 L16 10 L6 16 Z"} />
    </svg>
  );
}

function Source({ file }: { file: string }) {
  return (
    <a className="arch-source" href={SOURCE + file} target="_blank" rel="noreferrer">
      <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
        <path d="M7 6 L3 10 L7 14 M13 6 L17 10 L13 14" />
      </svg>
      <span>{file}</span>
    </a>
  );
}

function NodeBody({ node, onClose }: { node: BoardNode; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
  }, [node.id]);
  return (
    <div className="arch-body" key={node.id}>
      <p className={`arch-kind tone-${node.tone}`}>
        <span aria-hidden="true" />
        Part of the map
      </p>
      <h2 className="arch-heading">{node.title}</h2>
      <h3 className="arch-small-head">What it is</h3>
      <p className="arch-text">{node.detail.what}</p>
      <div className="arch-why">
        <h3>Why it is built this way</h3>
        <p>{node.detail.why}</p>
      </div>
      {node.detail.file && <Source file={node.detail.file} />}
      <button ref={close} type="button" className="arch-back-link" onClick={onClose}>
        <Arrow back /> Back to the story
      </button>
    </div>
  );
}

function WholeBody({ board, onGo }: { board: Board; onGo: (step: number) => void }) {
  return (
    <div className="arch-body" key="whole">
      <h2 className="arch-heading">The short version</h2>
      <p className="arch-text">{board.summary}</p>
      <div className="arch-why">
        <h3>Three ideas behind it</h3>
        <ul className="arch-ideas">
          {board.ideas.map((idea) => (
            <li key={idea}>{idea.replace("|", " ")}</li>
          ))}
        </ul>
      </div>
      <p className="arch-hint">Click any box to read about it, or build it up one piece at a time:</p>
      <ol className="arch-chapters">
        {board.steps.map((s, i) => (
          <li key={s.id}>
            <button type="button" onClick={() => onGo(i)}>
              <span className="arch-num">{i + 1}</span>
              {s.title}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function StepBody({ board, step }: { board: Board; step: number }) {
  const s = board.steps[step];
  return (
    <div className="arch-body" key={`${board.id}-${s.id}`}>
      <h2 className="arch-heading">{s.title}</h2>
      {s.text.map((t) => (
        <p key={t} className="arch-text">
          {t}
        </p>
      ))}
      {s.how && s.how.length > 0 && (
        <ol className="arch-how" aria-label="What happens, in order">
          {s.how.map((h, i) => (
            <li key={h}>
              <span className="arch-num is-ember" aria-hidden="true">
                {i + 1}
              </span>
              {h}
            </li>
          ))}
        </ol>
      )}
      {s.facts && s.facts.length > 0 && (
        <div className="arch-facts">
          <h3 className="arch-small-head">In numbers</h3>
          <dl>
            {s.facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <div className="arch-why">
        <h3>Why I did it this way</h3>
        <p>{s.why}</p>
        <h3>{s.whyNot.q}</h3>
        <p>{s.whyNot.a}</p>
      </div>
      <h3 className="arch-small-head">A fair question</h3>
      <details className="arch-fair">
        <summary>
          {s.fair.q}
          <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
            <path d="M5 8 L10 13 L15 8" />
          </svg>
        </summary>
        <p>{s.fair.a}</p>
      </details>
      <Source file={s.file} />
    </div>
  );
}

export function Panel({ board, step, node, auto, onGo, onAuto, onCloseNode }: Props) {
  const count = board.steps.length;
  const whole = step < 0;
  const last = step === count - 1;
  const next = whole ? "Build it up from the start" : last ? "See the whole map" : `Next: ${board.steps[step + 1].title}`;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [step, node]);

  return (
    <aside className="arch-panel" aria-label={board.story}>
      <div className="arch-panel-top">
        <div className="arch-panel-row">
          <span className="arch-chip" aria-hidden="true">
            {whole ? "∗" : step + 1}
          </span>
          <p className="arch-story">{whole ? "The whole map" : board.story}</p>
          <label className="arch-picker">
            <span className="sr-only">Jump to a step</span>
            <select value={step} onChange={(e) => onGo(Number(e.target.value))}>
              <option value={-1}>Whole map</option>
              {board.steps.map((s, i) => (
                <option key={s.id} value={i}>
                  {i + 1}. {s.title}
                </option>
              ))}
            </select>
            <span aria-hidden="true">All {count} steps</span>
            <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
              <path d="M5 8 L10 13 L15 8" />
            </svg>
          </label>
        </div>
        <ol className="arch-progress">
          {board.steps.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                aria-label={`Step ${i + 1}: ${s.title}`}
                aria-current={i === step ? "step" : undefined}
                className={!whole && i <= step ? "is-done" : ""}
                onClick={() => onGo(i)}
              />
            </li>
          ))}
        </ol>
      </div>

      <div className="arch-scroll" ref={scroller} aria-live="polite">
        {node ? <NodeBody node={node} onClose={onCloseNode} /> : whole ? <WholeBody board={board} onGo={onGo} /> : <StepBody board={board} step={step} />}
      </div>

      <div className="arch-controls">
        <button type="button" className="arch-square" onClick={() => onGo(step - 1)} disabled={whole} aria-label="Back one step">
          <Arrow back />
        </button>
        <button type="button" className="arch-square" onClick={onAuto} aria-pressed={auto} aria-label={auto ? "Pause" : "Play the steps"}>
          <PlayIcon playing={auto} />
        </button>
        <button type="button" className="arch-next" onClick={() => onGo(whole ? 0 : last ? -1 : step + 1)}>
          <span>{next}</span>
          <Arrow />
        </button>
      </div>
    </aside>
  );
}
