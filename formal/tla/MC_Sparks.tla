---- MODULE MC_Sparks ----
EXTENDS Sparks, TLC

CONSTANTS r1, r2, o1, o2

MCRuns == {r1, r2}
MCOrders == {o1, o2}
MCSymmetry == Permutations(MCRuns) \cup Permutations(MCOrders)

====
