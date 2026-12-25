---- MODULE Sparks ----
EXTENDS Naturals, FiniteSets

CONSTANTS Runs, Orders, Allowance, Pack, Budget, MinRun, MaxCost, MaxPeriods, MaxExtends, Fixed

Min(a, b) == IF a < b THEN a ELSE b
Max(a, b) == IF a > b THEN a ELSE b

RefundSteps == {50, 100}

VARIABLES granted, purchased, ledgerG, ledgerP, keys, period,
          st, rg, rp, rgPeriod, startPeriod, owed, charged, ext,
          paid, refundedPct, clawed, lost

vars == <<granted, purchased, ledgerG, ledgerP, keys, period,
          st, rg, rp, rgPeriod, startPeriod, owed, charged, ext,
          paid, refundedPct, clawed, lost>>

runVars == <<st, rg, rp, rgPeriod, startPeriod, owed, charged, ext>>
orderVars == <<paid, refundedPct, clawed>>

Init ==
  /\ granted = Allowance
  /\ purchased = 0
  /\ ledgerG = Allowance
  /\ ledgerP = 0
  /\ keys = {<<"grant", 0>>}
  /\ period = 0
  /\ st = [r \in Runs |-> "idle"]
  /\ rg = [r \in Runs |-> 0]
  /\ rp = [r \in Runs |-> 0]
  /\ rgPeriod = [r \in Runs |-> 0]
  /\ startPeriod = [r \in Runs |-> 0]
  /\ owed = [r \in Runs |-> 0]
  /\ charged = [r \in Runs |-> 0]
  /\ ext = [r \in Runs |-> 0]
  /\ paid = [o \in Orders |-> FALSE]
  /\ refundedPct = [o \in Orders |-> 0]
  /\ clawed = [o \in Orders |-> 0]
  /\ lost = 0

Apply(key, dg, dp) ==
  IF key \in keys
  THEN UNCHANGED <<granted, purchased, ledgerG, ledgerP, keys>>
  ELSE /\ keys' = keys \cup {key}
       /\ granted' = granted + dg
       /\ purchased' = purchased + dp
       /\ ledgerG' = ledgerG + dg
       /\ ledgerP' = ledgerP + dp

StartRun(r) ==
  /\ st[r] = "idle"
  /\ LET hold == Min(granted + purchased, Budget)
         fromG == Min(granted, hold)
     IN IF hold < MinRun
        THEN /\ st' = [st EXCEPT ![r] = "refused"]
             /\ UNCHANGED <<granted, purchased, ledgerG, ledgerP, keys, rg, rp, rgPeriod, startPeriod>>
        ELSE /\ st' = [st EXCEPT ![r] = "running"]
             /\ rg' = [rg EXCEPT ![r] = fromG]
             /\ rp' = [rp EXCEPT ![r] = hold - fromG]
             /\ rgPeriod' = [rgPeriod EXCEPT ![r] = fromG]
             /\ startPeriod' = [startPeriod EXCEPT ![r] = period]
             /\ Apply(<<"reserve", r, 0>>, 0 - fromG, 0 - (hold - fromG))
  /\ UNCHANGED <<period, owed, charged, ext, orderVars, lost>>

ExtendRun(r) ==
  /\ st[r] = "running"
  /\ ext[r] < MaxExtends
  /\ ext' = [ext EXCEPT ![r] = @ + 1]
  /\ LET add == Min(granted + purchased, Max(MinRun, Budget))
         fromG == Min(granted, add)
         held == rg[r] + rp[r]
     IN /\ add >= 1
        /\ rg' = [rg EXCEPT ![r] = @ + fromG]
        /\ rp' = [rp EXCEPT ![r] = @ + (add - fromG)]
        /\ rgPeriod' = [rgPeriod EXCEPT ![r] = @ + fromG]
        /\ Apply(<<"reserve", r, held>>, 0 - fromG, 0 - (add - fromG))
  /\ UNCHANGED <<period, st, startPeriod, owed, charged, orderVars, lost>>

Spend(r) ==
  /\ st[r] = "running"
  /\ owed[r] < MaxCost
  /\ owed' = [owed EXCEPT ![r] = @ + 1]
  /\ UNCHANGED <<granted, purchased, ledgerG, ledgerP, keys, period, st, rg, rp, rgPeriod, startPeriod, charged, ext, orderVars, lost>>

FinishRun(r) ==
  /\ st[r] = "running"
  /\ LET held == rg[r] + rp[r]
         charge == Min(owed[r], held)
         chargedG == Min(rg[r], charge)
         chargedP == charge - chargedG
         unusedG == rg[r] - chargedG
         thisPeriodG == IF startPeriod[r] = period THEN rg[r] ELSE rgPeriod[r]
         releaseG == IF Fixed
                     THEN Min(unusedG, thisPeriodG)
                     ELSE IF startPeriod[r] < period THEN 0 ELSE unusedG
         releaseP == rp[r] - chargedP
     IN /\ st' = [st EXCEPT ![r] = "done"]
        /\ charged' = [charged EXCEPT ![r] = charge]
        /\ lost' = lost + (Min(unusedG, thisPeriodG) - releaseG)
        /\ Apply(<<"release", r, 0>>, releaseG, releaseP)
  /\ UNCHANGED <<period, rg, rp, rgPeriod, startPeriod, owed, ext, orderVars>>

NewPeriod ==
  /\ period < MaxPeriods
  /\ period' = period + 1
  /\ rgPeriod' = [r \in Runs |-> 0]
  /\ keys' = keys \cup {<<"expire", period>>, <<"grant", period + 1>>}
  /\ granted' = Allowance
  /\ ledgerG' = ledgerG - granted + Allowance
  /\ UNCHANGED <<purchased, ledgerP, st, rg, rp, startPeriod, owed, charged, ext, orderVars, lost>>

OrderPaid(o) ==
  /\ IF paid[o]
     THEN UNCHANGED <<granted, purchased, ledgerG, ledgerP, keys, paid>>
     ELSE /\ paid' = [paid EXCEPT ![o] = TRUE]
          /\ Apply(<<"order", o>>, 0, Pack)
  /\ UNCHANGED <<period, runVars, refundedPct, clawed, lost>>

OrderRefunded(o, pct) ==
  /\ paid[o]
  /\ pct >= refundedPct[o]
  /\ LET target == (Pack * pct) \div 100
         back == IF Fixed
                 THEN Min(purchased, Max(0, target - clawed[o]))
                 ELSE Min(purchased, target)
     IN /\ IF <<"refund", o, pct>> \in keys
           THEN UNCHANGED clawed
           ELSE clawed' = [clawed EXCEPT ![o] = @ + back]
        /\ Apply(<<"refund", o, pct>>, 0, 0 - back)
  /\ refundedPct' = [refundedPct EXCEPT ![o] = pct]
  /\ UNCHANGED <<period, runVars, paid, lost>>

Next ==
  \/ \E r \in Runs : StartRun(r) \/ ExtendRun(r) \/ Spend(r) \/ FinishRun(r)
  \/ NewPeriod
  \/ \E o \in Orders : OrderPaid(o) \/ \E pct \in RefundSteps : OrderRefunded(o, pct)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ granted \in Nat /\ purchased \in Nat
  /\ st \in [Runs -> {"idle", "refused", "running", "done"}]

BalancesNeverNegative == granted >= 0 /\ purchased >= 0

LedgerMatchesWallet == ledgerG = granted /\ ledgerP = purchased

ChargeWithinHold == \A r \in Runs : charged[r] <= rg[r] + rp[r]

PurchasedConserved ==
  purchased + (LET S[rs \in SUBSET Runs] ==
                     IF rs = {} THEN 0
                     ELSE LET r == CHOOSE x \in rs : TRUE
                          IN (IF st[r] = "running" THEN rp[r]
                              ELSE IF st[r] = "done" THEN Min(rp[r], charged[r] - Min(rg[r], charged[r])) ELSE 0)
                             + S[rs \ {r}]
               IN S[Runs])
  + (LET C[os \in SUBSET Orders] ==
           IF os = {} THEN 0
           ELSE LET o == CHOOSE x \in os : TRUE IN clawed[o] + C[os \ {o}]
     IN C[Orders])
  = Pack * Cardinality({o \in Orders : paid[o]})

RefundNeverExceedsPack == \A o \in Orders : clawed[o] <= Pack

UnusedHoldsReturned == lost = 0

====
