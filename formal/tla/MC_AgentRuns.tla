---- MODULE MC_AgentRuns ----
EXTENDS AgentRuns, TLC

CONSTANTS r1, r2, r3, g1, g2

MCRuns == {r1, r2, r3}
MCGames == {g1, g2}
MCRunGame == (r1 :> g1) @@ (r2 :> g1) @@ (r3 :> g2)
MCSymmetry == Permutations({r1, r2})
MCRunsSmall == {r1, r2}
MCGamesSmall == {g1}

====
