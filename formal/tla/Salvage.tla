---- MODULE Salvage ----
EXTENDS Naturals

CONSTANTS Fixed

Candidates == <<"edited", "compiled", "pristine">>

VARIABLES editOk, compiledOk, at, saved, savedBuilds

vars == <<editOk, compiledOk, at, saved, savedBuilds>>

Builds(c) ==
  CASE c = "edited" -> editOk
    [] c = "compiled" -> compiledOk
    [] c = "pristine" -> TRUE

Ladder == IF Fixed THEN 3 ELSE 2

TypeOK ==
  /\ editOk \in BOOLEAN
  /\ compiledOk \in BOOLEAN
  /\ at \in 1..3
  /\ saved \in {"none", "edited", "compiled", "pristine"}
  /\ savedBuilds \in BOOLEAN

Init ==
  /\ editOk \in BOOLEAN
  /\ compiledOk \in BOOLEAN
  /\ at = 1
  /\ saved = "none"
  /\ savedBuilds = TRUE

TrySave ==
  /\ saved = "none"
  /\ LET c == Candidates[at]
         last == at = Ladder
     IN IF Builds(c) \/ last
        THEN /\ saved' = c
             /\ savedBuilds' = Builds(c)
             /\ UNCHANGED at
        ELSE /\ at' = at + 1
             /\ UNCHANGED <<saved, savedBuilds>>
  /\ UNCHANGED <<editOk, compiledOk>>

Done == saved # "none" /\ UNCHANGED vars

Next == TrySave \/ Done

Spec == Init /\ [][Next]_vars /\ WF_vars(TrySave)

SavedVersionBuilds == saved # "none" => savedBuilds

KeepsWorkingEdits == editOk => saved \in {"none", "edited"}

KeepsWorkingTheme == (compiledOk /\ ~editOk) => saved \in {"none", "compiled"}

AlwaysSaves == <>(saved # "none")

====
