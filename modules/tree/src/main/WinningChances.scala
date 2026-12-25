package lila.tree

import chess.eval.Eval.Cp
import chess.variant.*

// Winning chances in [-1, +1]: 2 / (1 + exp(-k * cp)) - 1, with cp clamped to ±1000.
// k is fitted per variant to rated blitz games between players in the top 1% of the variant:
// https://lichess.org/@/tolius/blog/-/lGMJZrYw
// Must stay in sync with ui/lib/src/ceval/winningChances.ts
object WinningChances:

  def k(variant: Variant): Double = variant match
    case Chess960 => 0.00507
    case Horde => 0.00315
    case RacingKings => 0.00245
    case Atomic => 0.00195
    case KingOfTheHill => 0.00186
    case ThreeCheck => 0.00151
    case Antichess => 0.00112
    case Crazyhouse => 0.00104
    case _ => 0.00361 // standard, from position

  def apply(variant: Variant, cp: Cp): Double =
    2 / (1 + Math.exp(-k(variant) * cp.ceiled.value)) - 1
