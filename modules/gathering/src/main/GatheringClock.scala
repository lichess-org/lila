package lila.gathering

import chess.Clock.IncrementSeconds

import lila.common.Form.*
import lila.core.i18n.{ I18nKey as trans, Translate }

object GatheringClock:

  val times: Seq[Double] = Seq(0d, 1 / 4d, 1 / 2d, 3 / 4d, 1d, 3 / 2d) ++ {
    (2 to 8 by 1) ++ (10 to 45 by 5) ++ (50 to 60 by 10)
  }.map(_.toDouble)
  val timeDefault = 2d
  def timeChoices(using Translate): Options[Double] = optionsDouble(times, formatLimit)
  private def formatLimit(minutes: Double)(using Translate): String =
    if minutes <= 0 then trans.site.nbMinutes.pluralSameTxt(0)
    else if minutes < 1 then trans.site.nbSeconds.pluralSameTxt((minutes * 60).toInt)
    else if minutes % 1 == 0 then trans.site.nbMinutes.pluralSameTxt(minutes.toInt)
    else trans.site.nbSeconds.pluralSameTxt((minutes * 60).toInt)

  val increments = IncrementSeconds.from:
    (0 to 2 by 1) ++ (3 to 7) ++ (10 to 30 by 5) ++ (40 to 60 by 10)
  val incrementDefault = IncrementSeconds(0)
  def incrementChoices(using Translate): Options[Int] =
    options(IncrementSeconds.raw(increments), trans.site.nbSeconds.pluralSameTxt(_))
