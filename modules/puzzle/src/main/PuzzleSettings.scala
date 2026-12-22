package lila.puzzle

import lila.common.HTTPRequest.{ queryStringGet, validColor }

case class PuzzleSettings(difficulty: PuzzleDifficulty, color: Option[Color])

object PuzzleSettings:

  val default = PuzzleSettings(PuzzleDifficulty.default, none)
  def default(color: Option[Color]) = PuzzleSettings(PuzzleDifficulty.default, color)

  def validate(using Req): Either[String, (PuzzleAngle, PuzzleSettings)] = for
    angle <- PuzzleAngle.findOrMix(queryStringGet("angle")).toRight("Invalid puzzle angle")
    difficulty <- PuzzleDifficulty
      .orDefault(queryStringGet("difficulty"))
      .toRight("Invalid puzzle difficulty")
    color <- validColor()
  yield (angle, PuzzleSettings(difficulty, color))

  def option(using req: Req) =
    PuzzleSettings(PuzzleDifficulty.orDefault(~queryStringGet("difficulty")), validColor().getOrElse(none))
