"use client";

import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * Shared between the live editor and the page header's actions: the header
 * needs to flush unsaved edits before saving a version, and to know when
 * the agent is working on the game.
 */
type Session = {
  agentBusy: boolean;
  setAgentBusy: (busy: boolean) => void;
  /** Saves every unsaved file. Resolves false if something couldn't be saved. */
  flush: () => Promise<boolean>;
  registerFlush: (fn: () => Promise<boolean>) => void;
};

const EditorSession = createContext<Session | null>(null);

export function EditorSessionProvider({ children }: { children: ReactNode }) {
  const [agentBusy, setAgentBusy] = useState(false);
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  const value = useMemo<Session>(
    () => ({
      agentBusy,
      setAgentBusy,
      flush: () => flushRef.current(),
      registerFlush: (fn) => {
        flushRef.current = fn;
      },
    }),
    [agentBusy],
  );
  return <EditorSession.Provider value={value}>{children}</EditorSession.Provider>;
}

/** The session, or a no-op one when the editor is used on its own. */
export function useEditorSession(): Session {
  return (
    useContext(EditorSession) ?? {
      agentBusy: false,
      setAgentBusy: () => {},
      flush: async () => true,
      registerFlush: () => {},
    }
  );
}
