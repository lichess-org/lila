package lila.round

import chess.format.{ Fen, Uci, UciDump }
import chess.{ ByColor, Centis, Ply, Position }
import org.apache.pekko.stream.scaladsl.*
import play.api.libs.json.*

import lila.common.Bus
import lila.common.Json.given
import lila.core.game.FinishGame
import lila.game.GameRepo
import lila.game.actorApi.MoveGameEvent
import lila.chat.{ Chat, ChatLine, UserLine }

final class ApiMoveStream(
    gameRepo: GameRepo,
    gameJsonView: lila.game.JsonView,
    lightUserApi: lila.user.LightUserApi
)(using Executor):

  private val delayMovesBy = 3

  def apply(game: Game, delayMoves: Boolean, withChat: Boolean): Source[JsObject, ?] =
    val delayingMoves = delayMoves && game.hasClock && game.playable
    // chat doesn't work with delay, as it applies to both moves and lines
    val chatId = delayingMoves.not.so:
      withChat.option(ChatId(s"${game.id}/w"))
    Source.futureSource:
      for
        initialFen <- gameRepo.initialFen(game)
        lightUsers <- lightUserApi.asyncManyOptions(game.players.mapList(_.userId))
      yield
        def makeGameJson(g: Game, full: Boolean) =
          val base =
            if full then gameJsonView.base(g, initialFen)
            else gameJsonView.immutable(g, initialFen)
          base ++ Json.obj(
            "players" -> JsObject(g.players.all.zip(lightUsers).map { (p, user) =>
              p.color.name -> gameJsonView.player(p, user)
            })
          )
        Source(List(makeGameJson(game, full = false))).concat(
          Source
            .queue[JsObject](
              (game.ply.value + delayMovesBy).atLeast(16),
              org.apache.pekko.stream.OverflowStrategy.dropHead
            )
            .mapMaterializedValue: queue =>
              val clocks =
                for
                  clk <- game.clock
                  clkHistory <- game.clockHistory
                yield clkHistory.map(Vector(clk.config.initTime) ++ _)
              val clockOffset = game.startColor.fold(0, 1)
              Position(game.variant, initialFen)
                .playPositions(game.sans)
                .foreach {
                  _.zipWithIndex.foreach: (s, index) =>
                    val clk = for
                      c <- clocks
                      white <- c.white.lift((index + 1 - clockOffset) >> 1)
                      black <- c.black.lift((index + clockOffset) >> 1)
                    yield ByColor(white, black)
                    queue.offer(
                      toJson(
                        s,
                        Fen.write(s, (game.startedAtPly + index).fullMoveNumber),
                        s.history.lastMove,
                        clk
                      )
                    )
                }
              if game.finished then
                queue.offer(makeGameJson(game, full = true))
                queue.complete()
              else
                val chan = MoveGameEvent.makeChan(game.id)
                val subEvent = Bus.subscribeFunDyn(chan):
                  case MoveGameEvent(g, fen, move) =>
                    queue.offer(toJson(g, fen, move.some))
                val subFinish = Bus.sub[FinishGame]:
                  case FinishGame(g, _) if g.id == game.id =>
                    queue.offer(makeGameJson(g, full = true))
                    if delayingMoves then for _ <- 1 to delayMovesBy do queue.offer(Json.obj())
                    queue.complete()
                val chat = chatId.map: chatId =>
                  Bus.subscribeFunDyn(Chat.chanOf(chatId)):
                    case ChatLine(chatId, line: UserLine, _) if line.isVisible =>
                      queue.offer(toJson(line))
                queue
                  .watchCompletion()
                  .addEffectAnyway:
                    Bus.unsubscribeDyn(subEvent, List(chan))
                    Bus.unsub[FinishGame](subFinish)
                    for id <- chatId; sub <- chat
                    do Bus.unsubscribeDyn(sub, List(Chat.chanOf(id)))
            .pipe: source =>
              if delayingMoves
              then source.sliding(delayMovesBy + 1).mapConcat(_.headOption)
              else source
        )
  end apply

  private def toJson(game: Game, fen: Fen.Full, lastMove: Option[Uci]): JsObject =
    toJson(
      game.position,
      fen,
      lastMove,
      game.clock.map: clk =>
        ByColor(clk.remainingTime)
    )

  private def toJson(
      position: Position,
      fen: Fen.Full,
      lastMove: Option[Uci],
      clock: Option[ByColor[Centis]]
  ): JsObject =
    clock.foldLeft(
      Json
        .obj("fen" -> fen)
        .add("lm" -> lastMove.map(UciDump.lastMove(_, position)))
    ): (js, clk) =>
      js ++ Json.obj("wc" -> clk.white.roundSeconds, "bc" -> clk.black.roundSeconds)

  private def toJson(line: UserLine) =
    Json.obj(
      "type" -> "chatLine",
      "username" -> line.username,
      "text" -> line.text
    )
