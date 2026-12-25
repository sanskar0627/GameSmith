---- MODULE GameEdits ----
EXTENDS Naturals, FiniteSets

CONSTANTS MaxVersion, MaxManualWrites, Fixed

Numbers == 1..MaxVersion

VARIABLES live, rows, pending, snap, rowContent, lockX,
          aPc, aNum, mPc, mWrites, rPc, rNum, pPc, pFirst, pSecond,
          writeDuringRun, writeDuringLock

vars == <<live, rows, pending, snap, rowContent, lockX,
          aPc, aNum, mPc, mWrites, rPc, rNum, pPc, pFirst, pSecond,
          writeDuringRun, writeDuringLock>>

Contents == {"v1", "agent", "manual"}

RunLive == aPc \in {"running", "wrote", "numbered", "snapped"}

NextNumber == IF rows = {} THEN 1 ELSE (CHOOSE n \in rows : \A m \in rows : m <= n) + 1

NextNumberInTx == LET all == rows \cup pending IN (CHOOSE n \in all : \A m \in all : m <= n) + 1

LockHeldByOther(me) == lockX # "none" /\ lockX # me

Init ==
  /\ live = "v1"
  /\ rows = {1}
  /\ pending = {}
  /\ snap = [n \in Numbers |-> IF n = 1 THEN "v1" ELSE "none"]
  /\ rowContent = [n \in Numbers |-> IF n = 1 THEN "v1" ELSE "none"]
  /\ lockX = "none"
  /\ aPc = "idle"
  /\ aNum = 0
  /\ mPc = "idle"
  /\ mWrites = 0
  /\ rPc = "idle"
  /\ rNum = 0
  /\ pPc = "idle"
  /\ pFirst = "none"
  /\ pSecond = "none"
  /\ writeDuringRun = FALSE
  /\ writeDuringLock = FALSE

WriteLive(value, byAgent) ==
  /\ live' = value
  /\ writeDuringLock' = (writeDuringLock \/ rPc \notin {"idle", "done"} \/ pPc \notin {"idle", "done"})
  /\ writeDuringRun' = (writeDuringRun \/ (~byAgent /\ RunLive))

agentVars == <<aPc, aNum>>
manualVars == <<mPc, mWrites>>
restoreVars == <<rPc, rNum>>
publishVars == <<pPc, pFirst, pSecond>>
flags == <<writeDuringRun, writeDuringLock>>

AgentCheck ==
  /\ aPc = "idle"
  /\ aPc' = "checked"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, lockX, aNum, manualVars, restoreVars, publishVars, flags>>

AgentInsert ==
  /\ aPc = "checked"
  /\ Fixed => lockX = "none"
  /\ aPc' = "running"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, lockX, aNum, manualVars, restoreVars, publishVars, flags>>

AgentWrite ==
  /\ aPc = "running"
  /\ aPc' = "wrote"
  /\ WriteLive("agent", TRUE)
  /\ UNCHANGED <<rows, pending, snap, rowContent, lockX, aNum, manualVars, restoreVars, publishVars>>

AgentSaveAtomic ==
  /\ Fixed
  /\ aPc = "wrote"
  /\ lockX = "none"
  /\ NextNumber <= MaxVersion
  /\ snap' = [snap EXCEPT ![NextNumber] = live]
  /\ rowContent' = [rowContent EXCEPT ![NextNumber] = live]
  /\ rows' = rows \cup {NextNumber}
  /\ aPc' = "done"
  /\ UNCHANGED <<live, pending, lockX, aNum, manualVars, restoreVars, publishVars, flags>>

AgentReadNumber ==
  /\ ~Fixed
  /\ aPc = "wrote"
  /\ NextNumber <= MaxVersion
  /\ aNum' = NextNumber
  /\ aPc' = "numbered"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, lockX, manualVars, restoreVars, publishVars, flags>>

AgentSnapshot ==
  /\ aPc = "numbered"
  /\ snap' = [snap EXCEPT ![aNum] = live]
  /\ aPc' = "snapped"
  /\ UNCHANGED <<live, rows, pending, rowContent, lockX, aNum, manualVars, restoreVars, publishVars, flags>>

AgentInsertVersion ==
  /\ aPc = "snapped"
  /\ aNum \notin pending
  /\ IF aNum \in rows
     THEN UNCHANGED <<rows, rowContent>>
     ELSE /\ rows' = rows \cup {aNum}
          /\ rowContent' = [rowContent EXCEPT ![aNum] = snap[aNum]]
  /\ aPc' = "done"
  /\ UNCHANGED <<live, pending, snap, lockX, aNum, manualVars, restoreVars, publishVars, flags>>

ManualCheck ==
  /\ ~Fixed
  /\ mPc = "idle"
  /\ mWrites < MaxManualWrites
  /\ ~RunLive
  /\ mPc' = "checked"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, lockX, mWrites, agentVars, restoreVars, publishVars, flags>>

ManualWrite ==
  /\ ~Fixed
  /\ mPc = "checked"
  /\ mPc' = "idle"
  /\ mWrites' = mWrites + 1
  /\ WriteLive("manual", FALSE)
  /\ UNCHANGED <<rows, pending, snap, rowContent, lockX, agentVars, restoreVars, publishVars>>

ManualWriteShared ==
  /\ Fixed
  /\ mWrites < MaxManualWrites
  /\ lockX = "none"
  /\ ~RunLive
  /\ mWrites' = mWrites + 1
  /\ WriteLive("manual", FALSE)
  /\ UNCHANGED <<rows, pending, snap, rowContent, lockX, mPc, agentVars, restoreVars, publishVars>>

RestoreLock ==
  /\ rPc = "idle"
  /\ lockX = "none"
  /\ ~RunLive
  /\ lockX' = "restore"
  /\ rPc' = "locked"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, rNum, agentVars, manualVars, publishVars, flags>>

RestoreKeep ==
  /\ rPc = "locked"
  /\ NextNumberInTx <= MaxVersion
  /\ snap' = [snap EXCEPT ![NextNumberInTx] = live]
  /\ rowContent' = [rowContent EXCEPT ![NextNumberInTx] = live]
  /\ pending' = pending \cup {NextNumberInTx}
  /\ rPc' = "kept"
  /\ UNCHANGED <<live, rows, lockX, rNum, agentVars, manualVars, publishVars, flags>>

RestoreStart ==
  /\ rPc = "kept"
  /\ live' = snap[1]
  /\ rPc' = "started"
  /\ UNCHANGED <<rows, pending, snap, rowContent, lockX, rNum, agentVars, manualVars, publishVars, flags>>

RestoreReadNumber ==
  /\ rPc = "started"
  /\ NextNumberInTx <= MaxVersion
  /\ rNum' = NextNumberInTx
  /\ rPc' = "numbered"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, lockX, agentVars, manualVars, publishVars, flags>>

RestoreSnapshot ==
  /\ rPc = "numbered"
  /\ snap' = [snap EXCEPT ![rNum] = live]
  /\ rowContent' = [rowContent EXCEPT ![rNum] = live]
  /\ pending' = pending \cup {rNum}
  /\ rPc' = "inserted"
  /\ UNCHANGED <<live, rows, lockX, rNum, agentVars, manualVars, publishVars, flags>>

RestoreCommit ==
  /\ rPc = "inserted"
  /\ rows' = rows \cup pending
  /\ pending' = {}
  /\ lockX' = "none"
  /\ rPc' = "done"
  /\ UNCHANGED <<live, snap, rowContent, rNum, agentVars, manualVars, publishVars, flags>>

PublishLock ==
  /\ pPc = "idle"
  /\ lockX = "none"
  /\ ~RunLive
  /\ lockX' = "publish"
  /\ pPc' = "locked"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, agentVars, manualVars, restoreVars, pFirst, pSecond, flags>>

PublishReadFirst ==
  /\ pPc = "locked"
  /\ pFirst' = live
  /\ pPc' = "half"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, lockX, agentVars, manualVars, restoreVars, pSecond, flags>>

PublishReadSecond ==
  /\ pPc = "half"
  /\ pSecond' = live
  /\ pPc' = "done"
  /\ lockX' = "none"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, agentVars, manualVars, restoreVars, pFirst, flags>>

AgentFinish ==
  /\ aPc \in {"running", "wrote"}
  /\ aPc' = "done"
  /\ UNCHANGED <<live, rows, pending, snap, rowContent, lockX, aNum, manualVars, restoreVars, publishVars, flags>>

Next ==
  \/ AgentCheck \/ AgentInsert \/ AgentWrite \/ AgentSaveAtomic \/ AgentReadNumber
  \/ AgentSnapshot \/ AgentInsertVersion \/ AgentFinish
  \/ ManualCheck \/ ManualWrite \/ ManualWriteShared
  \/ RestoreLock \/ RestoreKeep \/ RestoreStart \/ RestoreReadNumber \/ RestoreSnapshot \/ RestoreCommit
  \/ PublishLock \/ PublishReadFirst \/ PublishReadSecond

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ live \in Contents
  /\ rows \subseteq Numbers
  /\ pending \subseteq Numbers
  /\ lockX \in {"none", "restore", "publish"}

HistoryIntact == \A n \in rows : snap[n] = rowContent[n]

RestoreKeepsHistory == \A n \in rows : rowContent[n] # "none"

NoManualWriteDuringRun == ~writeDuringRun

LockedOperationsIsolated == ~writeDuringLock

PublishSnapshotConsistent == pPc = "done" => pFirst = pSecond

====
