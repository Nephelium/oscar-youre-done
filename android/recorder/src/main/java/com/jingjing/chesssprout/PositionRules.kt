package com.jingjing.chesssprout

import com.github.bhlangonijr.chesslib.Board

/**
 * Position legality shared with review/core.js (engineProblem / positionProblem / sanitizeRights).
 * Neither chesslib nor Stockfish validates these states; Stockfish behaviour is undefined for them (audit H2/L1).
 */
object PositionRules {
    // Callers check mate first, including on the 150th halfmove.
    fun automaticDraw(board: Board): Boolean = board.isStaleMate || board.isInsufficientMaterial ||
        board.halfMoveCounter >= 150 || board.isRepetition(5)
    private data class Right(val king: String,val kingPiece: Char,val rook: String,val rookPiece: Char)
    private val castlingSquares=mapOf('K' to Right("e1",'K',"h1",'R'),'Q' to Right("e1",'K',"a1",'R'),
        'k' to Right("e8",'k',"h8",'r'),'q' to Right("e8",'k',"a8",'r'))

    private fun rows(placement: String): List<String>? {
        val ranks=placement.split('/')
        if(ranks.size!=8)return null
        val expanded=ranks.map{rank->buildString{for(c in rank)if(c in '1'..'8')repeat(c.digitToInt()){append('.')}else append(c)}}
        return expanded.takeIf{it.all{row->row.length==8}}
    }
    private fun at(rows: List<String>,square: String)=rows[8-(square[1]-'0')][square[0]-'a']

    private fun castlingProblem(rows: List<String>,castling: String): Char? {
        if(castling=="-")return null
        for(right in castling) {
            val need=castlingSquares[right]?:return right
            if(at(rows,need.king)!=need.kingPiece || at(rows,need.rook)!=need.rookPiece)return right
        }
        return null
    }
    private fun enPassantValid(rows: List<String>,turn: String,ep: String): Boolean {
        if(ep=="-")return true
        if(!ep.matches(Regex("[a-h][36]")))return false
        val rank=ep[1]-'0'
        if(if(turn=="w")rank!=6 else rank!=3)return false
        val file=ep[0]
        val pawnRank=if(turn=="w")5 else 4;val fromRank=if(turn=="w")7 else 2
        return at(rows,"$file$pawnRank")==(if(turn=="w")'p' else 'P') && at(rows,"$file$rank")=='.' && at(rows,"$file$fromRank")=='.'
    }

    /** States that make the engine or chesslib undefined. Null when the position is safe to search. */
    fun problem(fen: String): String? {
        val fields=fen.trim().split(Regex("\\s+"))
        if(fields.size!=6 || fields[1] !in setOf("w","b"))return "局面格式不正确"
        val rows=rows(fields[0])?:return "局面格式不正确"
        val flat=rows.joinToString("")
        if(flat.any{it !in ".prnbqkPRNBQK"})return "局面格式不正确"
        if(flat.count{it=='K'}!=1 || flat.count{it=='k'}!=1)return "局面需要白王和黑王各一枚"
        if((rows[0]+rows[7]).any{it=='p' || it=='P'})return "第 1 横排和第 8 横排不能有兵"
        if(castlingProblem(rows,fields[2])!=null)return "易位权与王、车的位置不符"
        val board=runCatching{Board().apply{loadFromFen(fields.take(2).joinToString(" ")+" - - 0 1")}}.getOrNull()?:return "局面格式不正确"
        val mover=board.sideToMove
        if(board.squareAttackedBy(board.getKingSquare(mover.flip()),mover)!=0L)
            return "轮到${if(mover.toString()=="WHITE")"白方" else "黑方"}走，但对方的王正被将军，请核对先走方"
        return null
    }

    /** Strict check for newly confirmed start positions: also rejects an impossible en-passant square. */
    fun strictProblem(fen: String): String? {
        problem(fen)?.let{return it}
        val fields=fen.trim().split(Regex("\\s+"))
        return if(enPassantValid(rows(fields[0])!!,fields[1],fields[3]))null else "吃过路兵格与棋子位置不符"
    }

    /** Drops castling rights and en-passant squares that the pieces contradict. */
    fun sanitize(fen: String): String {
        val fields=fen.trim().split(Regex("\\s+")).toMutableList()
        if(fields.size!=6)return fen
        val rows=rows(fields[0])?:return fen
        var castling=if(fields[2]=="-")"" else fields[2]
        while(true){val bad=castlingProblem(rows,castling.ifEmpty{"-"})?:break;castling=castling.replace(bad.toString(),"")}
        fields[2]=castling.ifEmpty{"-"}
        if(!enPassantValid(rows,fields[1],fields[3]))fields[3]="-"
        return fields.joinToString(" ")
    }
}
