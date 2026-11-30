package com.jingjing.chesssprout

import com.github.bhlangonijr.chesslib.Board
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Regression tests for the 2026-11-01 code audit (H2, L1, M4, M9, M12). */
class AuditHardeningTest {
    @Test fun claimablePositionsStillAllowMovesBeforeAutomaticDraw() {
        val board = Board()
        repeat(4) { cycle ->
            listOf("Nf3", "Nf6", "Ng1", "Ng8").forEach { assertTrue(board.doMove(it)) }
            assertEquals(cycle == 3, PositionRules.automaticDraw(board))
        }
        for (clock in listOf(100, 149, 150)) {
            board.loadFromFen("4k3/8/8/8/8/8/R7/4K3 w - - $clock 80")
            assertEquals(clock == 150, PositionRules.automaticDraw(board))
        }
    }
    private fun placement(vararg moves: String): String {val b=Board();moves.forEach{b.doMove(it)};return b.fen.substringBefore(' ')}

    @Test fun illegalPositionsAreRejectedBeforeTheEngine() {
        assertNull(PositionRules.problem(Board().fen))
        assertNull(PositionRules.problem("4k3/8/8/8/8/8/4Q3/4K3 b - - 0 1"))
        // White to move while the black king is in check: Stockfish behaviour is undefined.
        assertNotNull(PositionRules.problem("4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1"))
        assertNotNull(PositionRules.problem("P3k3/8/8/8/8/8/8/4K3 w - - 0 1"))
        assertNotNull(PositionRules.problem("4k3/8/8/8/8/8/8/4K3 w KQ - 0 1"))
        assertNotNull(PositionRules.problem("8/8/8/8/8/8/8/4K3 w - - 0 1"))
        assertNotNull(PositionRules.problem("not a fen"))
        assertNull(PositionRules.problem("4k3/8/8/8/8/8/8/4K2R w K - 0 1"))
    }

    @Test fun strictStartRejectsImpossibleEnPassantAndSanitizeRepairsRights() {
        assertNull(PositionRules.strictProblem("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1"))
        assertNotNull(PositionRules.strictProblem("4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1"))
        assertEquals("4k3/8/8/8/8/8/8/4K2R w K - 0 1",PositionRules.sanitize("4k3/8/8/8/8/8/8/4K2R w KQkq - 0 1"))
        assertEquals("4k3/8/8/4P3/8/8/8/4K3 w - - 0 1",PositionRules.sanitize("4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1"))
        assertEquals(Board().fen,PositionRules.sanitize(Board().fen))
    }

    @Test fun completeGamesNeverTruncateTheMainlineOnARevisitedPosition() {
        val fresh=CaptureTracker().apply{allowRollback=false}
        assertEquals("move",fresh.accept(placement("e4")).kind)
        assertEquals(listOf("e7e5","g1f3"),fresh.accept(placement("e4","e5","Nf3")).moves)
        // A review screen showing an earlier position must not be read as an undo.
        assertNotEquals("undo",fresh.accept(placement("e4","e5")).kind)
        assertEquals(listOf("e2e4","e7e5","g1f3"),fresh.moves)
        // Exercises keep the existing rollback behaviour.
        val exercise=CaptureTracker()
        exercise.accept(placement("e4"));exercise.accept(placement("e4","e5","Nf3"))
        assertEquals("undo",exercise.accept(placement("e4","e5")).kind)
    }

    @Test fun budgetLimitedFailuresAreNotRecomputedEveryFrame() {
        val t=CaptureTracker()
        val far=placement("e4","e5","Nf3","Nc6")
        val first=t.accept(far,nodeBudget=5)
        assertEquals("unmatched",first.kind)
        assertTrue(t.lastSearchLimited)
        assertTrue(t.lastSearchNodes>0)
        val second=t.accept(far,nodeBudget=5)
        assertEquals("unmatched",second.kind)
        assertEquals(0,t.lastSearchNodes)
        // A real move clears the cache together with the confirmed board.
        assertEquals("move",t.accept(placement("e4")).kind)
    }

    @Test fun savingAnOlderRecordKeepsDeeperAnalysisFromDisk() {
        fun result(engine: String,depth: Int)=JSONObject("""{"engine":"$engine","lines":[{"depth":$depth,"cp":10}]}""")
        val disk=JSONObject().put("a",result("SF",22)).put("b",result("SF",12)).put("c",result("SF",30))
        val incoming=JSONObject().put("a",result("SF",10)).put("b",result("SF",18)).put("c",result("SF-new",4))
        val merged=GameStore.mergeAnalyses(disk,incoming)
        assertEquals(22,merged.getJSONObject("a").getJSONArray("lines").getJSONObject(0).getInt("depth"))
        assertEquals(18,merged.getJSONObject("b").getJSONArray("lines").getJSONObject(0).getInt("depth"))
        assertEquals("SF-new",merged.getJSONObject("c").getString("engine"))
        val onlyDisk=GameStore.mergeAnalyses(JSONObject().put("d",result("SF",9)),JSONObject())
        assertTrue(onlyDisk.has("d"))
    }
}
