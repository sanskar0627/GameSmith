"use client";

import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";

type Session = {
  agentBusy: boolean;
  setAgentBusy: (busy: boolean) => void;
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
