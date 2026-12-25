---- MODULE AgentRuns ----
EXTENDS Naturals, FiniteSets

CONSTANTS Runs, Games, RunGame, Fixed, FenceOnDelete, LostCancel

Terminal == {"settled", "failed", "canceled"}

VARIABLES st, ex, hb, cancel, deleted, delPc, delSeen, settles, badSave, sinceBeat, postDelete

vars == <<st, ex, hb, cancel, deleted, delPc, delSeen, settles, badSave, sinceBeat, postDelete>>

WorkVars == <<sinceBeat, postDelete>>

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
  /\ sinceBeat \in [Runs -> 0..1]
  /\ postDelete \in [Runs -> 0..2]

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
  /\ sinceBeat = [r \in Runs |-> 0]
  /\ postDelete = [r \in Runs |-> 0]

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
  /\ UNCHANGED WorkVars

Insert(r) ==
  /\ st[r] = "checked"
  /\ IF (Fixed /\ deleted[RunGame[r]]) \/ Running(RunGame[r]) # {}
     THEN /\ st' = [st EXCEPT ![r] = "rejected"]
          /\ UNCHANGED ex
     ELSE /\ st' = [st EXCEPT ![r] = "running"]
          /\ ex' = [ex EXCEPT ![r] = "pending"]
  /\ UNCHANGED <<hb, cancel, deleted, delPc, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

Dispatch(r) ==
  /\ ex[r] = "pending"
  /\ ex' = [ex EXCEPT ![r] = "queued"]
  /\ UNCHANGED <<st, hb, cancel, deleted, delPc, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

DispatchFails(r) ==
  /\ ex[r] = "pending"
  /\ FinishRun(r, "failed")
  /\ ex' = [ex EXCEPT ![r] = "done"]
  /\ UNCHANGED <<hb, cancel, deleted, delPc, delSeen, badSave>>
  /\ UNCHANGED WorkVars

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
  /\ UNCHANGED WorkVars

SaveVersion(r) ==
  /\ ex[r] = "exec"
  /\ Fixed => (st[r] = "running" /\ ~deleted[RunGame[r]])
  /\ badSave' = (badSave \/ st[r] # "running" \/ deleted[RunGame[r]])
  /\ UNCHANGED <<st, ex, hb, cancel, deleted, delPc, delSeen, settles>>
  /\ UNCHANGED WorkVars

Finish(r) ==
  /\ ex[r] = "exec"
  /\ \E outcome \in {"settled", "failed"} \cup (IF cancel[r] THEN {"canceled"} ELSE {}) :
       \/ FinishRun(r, outcome)
       \/ UNCHANGED <<st, settles>>
  /\ ex' = [ex EXCEPT ![r] = "done"]
  /\ UNCHANGED <<hb, cancel, deleted, delPc, delSeen, badSave>>
  /\ UNCHANGED WorkVars

Fence(r) ==
  /\ Fixed
  /\ ex[r] = "exec"
  /\ \/ /\ st[r] # "running"
        /\ ex' = [ex EXCEPT ![r] = "done"]
        /\ UNCHANGED cancel
     \/ /\ FenceOnDelete
        /\ st[r] = "running"
        /\ deleted[RunGame[r]]
        /\ ~cancel[r]
        /\ cancel' = [cancel EXCEPT ![r] = TRUE]
        /\ UNCHANGED ex
  /\ sinceBeat' = [sinceBeat EXCEPT ![r] = 0]
  /\ UNCHANGED <<st, hb, deleted, delPc, delSeen, settles, badSave, postDelete>>

Work(r) ==
  /\ LostCancel
  /\ ex[r] = "exec"
  /\ st[r] = "running"
  /\ ~cancel[r]
  /\ sinceBeat[r] = 0
  /\ sinceBeat' = [sinceBeat EXCEPT ![r] = 1]
  /\ postDelete' = [postDelete EXCEPT ![r] = IF deleted[RunGame[r]] THEN IF @ < 2 THEN @ + 1 ELSE 2 ELSE @]
  /\ UNCHANGED <<st, ex, hb, cancel, deleted, delPc, delSeen, settles, badSave>>

HeartbeatOk(r) ==
  /\ LostCancel
  /\ ex[r] = "exec"
  /\ st[r] = "running"
  /\ sinceBeat[r] = 1
  /\ ~(FenceOnDelete /\ deleted[RunGame[r]])
  /\ sinceBeat' = [sinceBeat EXCEPT ![r] = 0]
  /\ UNCHANGED <<st, ex, hb, cancel, deleted, delPc, delSeen, settles, badSave, postDelete>>

Crash(r) ==
  /\ ex[r] = "exec"
  /\ ex' = [ex EXCEPT ![r] = "dead"]
  /\ UNCHANGED <<st, hb, cancel, deleted, delPc, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

GoStale(r) ==
  /\ st[r] = "running"
  /\ hb[r] = "fresh"
  /\ hb' = [hb EXCEPT ![r] = "stale"]
  /\ UNCHANGED <<st, ex, cancel, deleted, delPc, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

Beat(r) ==
  /\ ex[r] = "exec"
  /\ st[r] = "running"
  /\ hb[r] = "stale"
  /\ hb' = [hb EXCEPT ![r] = "fresh"]
  /\ UNCHANGED <<st, ex, cancel, deleted, delPc, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

Sweep(r) ==
  /\ st[r] = "running"
  /\ hb[r] = "stale"
  /\ FinishRun(r, "failed")
  /\ UNCHANGED <<ex, hb, cancel, deleted, delPc, delSeen, badSave>>
  /\ UNCHANGED WorkVars

Cancel(r) ==
  /\ st[r] = "running"
  /\ ~cancel[r]
  /\ cancel' = [cancel EXCEPT ![r] = TRUE]
  /\ UNCHANGED <<st, ex, hb, deleted, delPc, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

DeleteRead(g) ==
  /\ IF Fixed THEN delPc[g] = "written" ELSE (delPc[g] = "idle" /\ ~deleted[g])
  /\ delSeen' = [delSeen EXCEPT ![g] = Running(g)]
  /\ delPc' = [delPc EXCEPT ![g] = "read"]
  /\ UNCHANGED <<st, ex, hb, cancel, deleted, settles, badSave>>
  /\ UNCHANGED WorkVars

DeleteWrite(g) ==
  /\ IF Fixed THEN (delPc[g] = "idle" /\ ~deleted[g]) ELSE delPc[g] = "read"
  /\ deleted' = [deleted EXCEPT ![g] = TRUE]
  /\ delPc' = [delPc EXCEPT ![g] = "written"]
  /\ UNCHANGED <<st, ex, hb, cancel, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

DeleteCancel(g) ==
  /\ IF Fixed THEN delPc[g] = "read" ELSE delPc[g] = "written"
  /\ deleted[g]
  /\ cancel' = [r \in Runs |-> IF r \in delSeen[g] THEN TRUE ELSE cancel[r]]
  /\ delPc' = [delPc EXCEPT ![g] = "done"]
  /\ UNCHANGED <<st, ex, hb, deleted, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

DeleteCancelLost(g) ==
  /\ LostCancel
  /\ IF Fixed THEN delPc[g] = "read" ELSE delPc[g] = "written"
  /\ deleted[g]
  /\ delPc' = [delPc EXCEPT ![g] = "done"]
  /\ UNCHANGED <<st, ex, hb, cancel, deleted, delSeen, settles, badSave>>
  /\ UNCHANGED WorkVars

Next ==
  \/ \E r \in Runs :
       \/ Request(r) \/ Insert(r) \/ Dispatch(r) \/ DispatchFails(r) \/ WorkerStart(r)
       \/ SaveVersion(r) \/ Finish(r) \/ Fence(r) \/ Crash(r) \/ GoStale(r) \/ Beat(r)
       \/ Sweep(r) \/ Cancel(r) \/ Work(r) \/ HeartbeatOk(r)
  \/ \E g \in Games : DeleteRead(g) \/ DeleteWrite(g) \/ DeleteCancel(g) \/ DeleteCancelLost(g)

Fairness ==
  /\ \A r \in Runs :
       /\ WF_vars(Insert(r))
       /\ WF_vars(Dispatch(r))
       /\ WF_vars(WorkerStart(r))
       /\ WF_vars(Finish(r))
       /\ WF_vars(Fence(r))
       /\ WF_vars(Sweep(r))
       /\ WF_vars(GoStale(r) /\ ex[r] # "exec")
       /\ WF_vars(HeartbeatOk(r))
  /\ \A g \in Games : WF_vars(DeleteRead(g) /\ delPc[g] # "idle") /\ WF_vars(DeleteWrite(g) /\ delPc[g] # "idle") /\ WF_vars(DeleteCancel(g) \/ DeleteCancelLost(g))

Spec == Init /\ [][Next]_vars /\ Fairness

OneRunningPerGame == \A g \in Games : Cardinality(Running(g)) <= 1

SettledExactlyOnce ==
  \A r \in Runs :
    /\ settles[r] <= 1
    /\ (st[r] \in Terminal) <=> (settles[r] = 1)

NoSaveByStoppedRun == ~badSave

DeleteCancelsRuns ==
  \A g \in Games : delPc[g] = "done" => \A r \in RunsOf(g) : st[r] = "running" => cancel[r]

BoundedWorkAfterDelete == \A r \in Runs : postDelete[r] <= 1

DeletedRunsEnd == \A r \in Runs : (deleted[RunGame[r]] /\ ex[r] = "exec") ~> ex[r] \in {"done", "dead"}

AtMostOneExecutorPerGame ==
  \A g \in Games : Cardinality({r \in RunsOf(g) : ex[r] = "exec"}) <= 1

EveryRunEnds == \A r \in Runs : st[r] = "running" ~> st[r] \in Terminal

ExecutorsStop == \A r \in Runs : ex[r] = "exec" ~> ex[r] \in {"done", "dead"}

CanceledRunEnds == \A r \in Runs : (cancel[r] /\ st[r] = "running") ~> st[r] \in Terminal

====
