---- MODULE AgentRuns ----
EXTENDS Naturals, FiniteSets

CONSTANTS Runs, Games, RunGame, Fixed

Terminal == {"settled", "failed", "canceled"}

VARIABLES st, ex, hb, cancel, deleted, delPc, delSeen, settles, badSave

vars == <<st, ex, hb, cancel, deleted, delPc, delSeen, settles, badSave>>

RunsOf(g) == {r \in Runs : RunGame[r] = g}

Running(g) == {r \in RunsOf(g) : st[r] = "running"}

TypeOK ==
  /\ st \in [Runs -> {"idle", "checked", "rejected", "running"} \cup Terminal]
  /\ ex \in [Runs -> {"none", "pending", "queued", "exec", "dead", "done"}]
  /\ hb \in [Runs -> {"fresh", "stale"}]
  /\ cancel \in [Runs -> BOOLEAN]
  /\ deleted \in [Games -> BOOLEAN]
  /\ delPc \in [Games -> {"idle", "read", "written", "done"}]
  /\ delSeen \in [Games -> SUBSET Runs]
  /\ settles \in [Runs -> 0..3]
  /\ badSave \in BOOLEAN

Init ==
  /\ st = [r \in Runs |-> "idle"]
  /\ ex = [r \in Runs |-> "none"]
  /\ hb = [r \in Runs |-> "fresh"]
  /\ cancel = [r \in Runs |-> FALSE]
  /\ deleted = [g \in Games |-> FALSE]
  /\ delPc = [g \in Games |-> "idle"]
  /\ delSeen = [g \in Games |-> {}]
  /\ settles = [r \in Runs |-> 0]
  /\ badSave = FALSE

FinishRun(r, outcome) ==
  IF st[r] = "running"
  THEN /\ st' = [st EXCEPT ![r] = outcome]
       /\ settles' = [settles EXCEPT ![r] = @ + 1]
  ELSE UNCHANGED <<st, settles>>

Request(r) ==
  /\ st[r] = "idle"
  /\ ~deleted[RunGame[r]]
  /\ st' = [st EXCEPT ![r] = "checked"]
  /\ UNCHANGED <<ex, hb, cancel, deleted, delPc, delSeen, settles, badSave>>

Insert(r) ==
  /\ st[r] = "checked"
  /\ IF (Fixed /\ deleted[RunGame[r]]) \/ Running(RunGame[r]) # {}
     THEN /\ st' = [st EXCEPT ![r] = "rejected"]
          /\ UNCHANGED ex
     ELSE /\ st' = [st EXCEPT ![r] = "running"]
          /\ ex' = [ex EXCEPT ![r] = "pending"]
  /\ UNCHANGED <<hb, cancel, deleted, delPc, delSeen, settles, badSave>>

Dispatch(r) ==
  /\ ex[r] = "pending"
  /\ ex' = [ex EXCEPT ![r] = "queued"]
  /\ UNCHANGED <<st, hb, cancel, deleted, delPc, delSeen, settles, badSave>>

DispatchFails(r) ==
  /\ ex[r] = "pending"
  /\ FinishRun(r, "failed")
  /\ ex' = [ex EXCEPT ![r] = "done"]
  /\ UNCHANGED <<hb, cancel, deleted, delPc, delSeen, badSave>>

WorkerStart(r) ==
  /\ ex[r] = "queued"
  /\ IF st[r] # "running"
     THEN /\ ex' = [ex EXCEPT ![r] = "done"]
          /\ UNCHANGED <<st, settles>>
     ELSE IF deleted[RunGame[r]]
          THEN /\ FinishRun(r, "failed")
               /\ ex' = [ex EXCEPT ![r] = "done"]
          ELSE /\ ex' = [ex EXCEPT ![r] = "exec"]
               /\ UNCHANGED <<st, settles>>
  /\ UNCHANGED <<hb, cancel, deleted, delPc, delSeen, badSave>>

SaveVersion(r) ==
  /\ ex[r] = "exec"
  /\ Fixed => (st[r] = "running" /\ ~deleted[RunGame[r]])
  /\ badSave' = (badSave \/ st[r] # "running" \/ deleted[RunGame[r]])
  /\ UNCHANGED <<st, ex, hb, cancel, deleted, delPc, delSeen, settles>>

Finish(r) ==
  /\ ex[r] = "exec"
  /\ \E outcome \in {"settled", "failed"} \cup (IF cancel[r] THEN {"canceled"} ELSE {}) :
       \/ FinishRun(r, outcome)
       \/ UNCHANGED <<st, settles>>
  /\ ex' = [ex EXCEPT ![r] = "done"]
  /\ UNCHANGED <<hb, cancel, deleted, delPc, delSeen, badSave>>

Fence(r) ==
  /\ Fixed
  /\ ex[r] = "exec"
  /\ st[r] # "running"
  /\ ex' = [ex EXCEPT ![r] = "done"]
  /\ UNCHANGED <<st, hb, cancel, deleted, delPc, delSeen, settles, badSave>>

Crash(r) ==
  /\ ex[r] = "exec"
  /\ ex' = [ex EXCEPT ![r] = "dead"]
  /\ UNCHANGED <<st, hb, cancel, deleted, delPc, delSeen, settles, badSave>>

GoStale(r) ==
  /\ st[r] = "running"
  /\ hb[r] = "fresh"
  /\ hb' = [hb EXCEPT ![r] = "stale"]
  /\ UNCHANGED <<st, ex, cancel, deleted, delPc, delSeen, settles, badSave>>

Beat(r) ==
  /\ ex[r] = "exec"
  /\ st[r] = "running"
  /\ hb[r] = "stale"
  /\ hb' = [hb EXCEPT ![r] = "fresh"]
  /\ UNCHANGED <<st, ex, cancel, deleted, delPc, delSeen, settles, badSave>>

Sweep(r) ==
  /\ st[r] = "running"
  /\ hb[r] = "stale"
  /\ FinishRun(r, "failed")
  /\ UNCHANGED <<ex, hb, cancel, deleted, delPc, delSeen, badSave>>

Cancel(r) ==
  /\ st[r] = "running"
  /\ ~cancel[r]
  /\ cancel' = [cancel EXCEPT ![r] = TRUE]
  /\ UNCHANGED <<st, ex, hb, deleted, delPc, delSeen, settles, badSave>>

DeleteRead(g) ==
  /\ IF Fixed THEN delPc[g] = "written" ELSE (delPc[g] = "idle" /\ ~deleted[g])
  /\ delSeen' = [delSeen EXCEPT ![g] = Running(g)]
  /\ delPc' = [delPc EXCEPT ![g] = "read"]
  /\ UNCHANGED <<st, ex, hb, cancel, deleted, settles, badSave>>

DeleteWrite(g) ==
  /\ IF Fixed THEN (delPc[g] = "idle" /\ ~deleted[g]) ELSE delPc[g] = "read"
  /\ deleted' = [deleted EXCEPT ![g] = TRUE]
  /\ delPc' = [delPc EXCEPT ![g] = "written"]
  /\ UNCHANGED <<st, ex, hb, cancel, delSeen, settles, badSave>>

DeleteCancel(g) ==
  /\ IF Fixed THEN delPc[g] = "read" ELSE delPc[g] = "written"
  /\ deleted[g]
  /\ cancel' = [r \in Runs |-> IF r \in delSeen[g] THEN TRUE ELSE cancel[r]]
  /\ delPc' = [delPc EXCEPT ![g] = "done"]
  /\ UNCHANGED <<st, ex, hb, deleted, delSeen, settles, badSave>>

Next ==
  \/ \E r \in Runs :
       \/ Request(r) \/ Insert(r) \/ Dispatch(r) \/ DispatchFails(r) \/ WorkerStart(r)
       \/ SaveVersion(r) \/ Finish(r) \/ Fence(r) \/ Crash(r) \/ GoStale(r) \/ Beat(r)
       \/ Sweep(r) \/ Cancel(r)
  \/ \E g \in Games : DeleteRead(g) \/ DeleteWrite(g) \/ DeleteCancel(g)

Fairness ==
  /\ \A r \in Runs :
       /\ WF_vars(Insert(r))
       /\ WF_vars(Dispatch(r))
       /\ WF_vars(WorkerStart(r))
       /\ WF_vars(Finish(r))
       /\ WF_vars(Fence(r))
       /\ WF_vars(Sweep(r))
       /\ WF_vars(GoStale(r) /\ ex[r] # "exec")
  /\ \A g \in Games : WF_vars(DeleteRead(g) /\ delPc[g] # "idle") /\ WF_vars(DeleteWrite(g) /\ delPc[g] # "idle") /\ WF_vars(DeleteCancel(g))

Spec == Init /\ [][Next]_vars /\ Fairness

OneRunningPerGame == \A g \in Games : Cardinality(Running(g)) <= 1

SettledExactlyOnce ==
  \A r \in Runs :
    /\ settles[r] <= 1
    /\ (st[r] \in Terminal) <=> (settles[r] = 1)

NoSaveByStoppedRun == ~badSave

DeleteCancelsRuns ==
  \A g \in Games : delPc[g] = "done" => \A r \in RunsOf(g) : st[r] = "running" => cancel[r]

AtMostOneExecutorPerGame ==
  \A g \in Games : Cardinality({r \in RunsOf(g) : ex[r] = "exec"}) <= 1

EveryRunEnds == \A r \in Runs : st[r] = "running" ~> st[r] \in Terminal

ExecutorsStop == \A r \in Runs : ex[r] = "exec" ~> ex[r] \in {"done", "dead"}

CanceledRunEnds == \A r \in Runs : (cancel[r] /\ st[r] = "running") ~> st[r] \in Terminal

====
