package lila.tournament

import chess.format.Fen
import chess.variant.Variant

import lila.core.i18n.{ I18nKey, Translate }
import lila.rating.PerfType

private object TournamentName:

  def apply(tour: Tournament, full: Boolean)(using Translate): String =
    val storedName = tour.name.replace("Lichess", "Taktikon")
    tour.scheduleData.fold(if full then s"$storedName Arena" else storedName): (freq, speed) =>
      TournamentName(tour, freq, speed, full)

  def apply(tour: Tournament, freq: Schedule.Freq, speed: Schedule.Speed, full: Boolean)(using
      Translate
  ): String =
    of(tour.variant, tour.conditions, tour.position, freq, speed, full)

  def apply(sched: Schedule, full: Boolean)(using Translate): String =
    of(sched.variant, sched.conditions, sched.position, sched.freq, sched.speed, full)

  def of(
      variant: Variant,
      conditions: TournamentCondition.All,
      position: Option[Fen.Standard],
      freq: Schedule.Freq,
      speed: Schedule.Speed,
      full: Boolean
  )(using Translate): String =
    import Schedule.Freq.*
    import Schedule.Speed.*
    import lila.core.i18n.I18nKey.tourname.*
    if variant.standard && position.isEmpty then
      (conditions.minRating, conditions.maxRating) match
        case (None, None) =>
          (freq, speed) match
            case (Hourly, Rapid) if full => hourlyRapidArena.txt()
            case (Hourly, Rapid) => hourlyRapid.txt()
            case (Hourly, _) if full => hourlyXArena.txt(speed.trans)
            case (Hourly, _) => hourlyX.txt(speed.trans)
            case (Daily, Rapid) if full => dailyRapidArena.txt()
            case (Daily, Rapid) => dailyRapid.txt()
            case (Daily, Classical) if full => dailyClassicalArena.txt()
            case (Daily, Classical) => dailyClassical.txt()
            case (Daily, _) if full => dailyXArena.txt(speed.trans)
            case (Daily, _) => dailyX.txt(speed.trans)
            case (Eastern, Rapid) if full => easternRapidArena.txt()
            case (Eastern, Rapid) => easternRapid.txt()
            case (Eastern, Classical) if full => easternClassicalArena.txt()
            case (Eastern, Classical) => easternClassical.txt()
            case (Eastern, _) if full => easternXArena.txt(speed.trans)
            case (Eastern, _) => easternX.txt(speed.trans)
            case (Weekly, Rapid) if full => weeklyRapidArena.txt()
            case (Weekly, Rapid) => weeklyRapid.txt()
            case (Weekly, Classical) if full => weeklyClassicalArena.txt()
            case (Weekly, Classical) => weeklyClassical.txt()
            case (Weekly, _) if full => weeklyXArena.txt(speed.trans)
            case (Weekly, _) => weeklyX.txt(speed.trans)
            case (Monthly, Rapid) if full => monthlyRapidArena.txt()
            case (Monthly, Rapid) => monthlyRapid.txt()
            case (Monthly, Classical) if full => monthlyClassicalArena.txt()
            case (Monthly, Classical) => monthlyClassical.txt()
            case (Monthly, _) if full => monthlyXArena.txt(speed.trans)
            case (Monthly, _) => monthlyX.txt(speed.trans)
            case (Yearly, Rapid) if full => yearlyRapidArena.txt()
            case (Yearly, Rapid) => yearlyRapid.txt()
            case (Yearly, Classical) if full => yearlyClassicalArena.txt()
            case (Yearly, Classical) => yearlyClassical.txt()
            case (Yearly, _) if full => yearlyXArena.txt(speed.trans)
            case (Yearly, _) => yearlyX.txt(speed.trans)
            case (Shield, Rapid) if full => rapidShieldArena.txt()
            case (Shield, Rapid) => rapidShield.txt()
            case (Shield, Classical) if full => classicalShieldArena.txt()
            case (Shield, Classical) => classicalShield.txt()
            case (Shield, _) if full => xShieldArena.txt(speed.trans)
            case (Shield, _) => xShield.txt(speed.trans)
            case _ if full => xArena.txt(s"${freq.toString} ${speed.trans}")
            case _ => s"${freq.toString} ${speed.trans}"
        case (Some(_), _) if full => eliteXArena.txt(speed.trans)
        case (Some(_), _) => eliteX.txt(speed.trans)
        case (_, Some(max)) if full => s"≤${max.rating} ${xArena.txt(speed.trans)}"
        case (_, Some(max)) => s"≤${max.rating} ${speed.trans}"
    else if variant.standard then
      val n = position.flatMap(lila.gathering.Thematic.byFen).fold(speed.trans) { pos =>
        s"${pos.family.name} ${speed.trans}"
      }
      if full then xArena.txt(n) else n
    else
      val v = PerfKey.byVariant(variant).map(PerfType(_)).fold(variant.name)(_.trans)
      freq match
        case Hourly if full => hourlyXArena.txt(v)
        case Hourly => hourlyX.txt(v)
        case Daily if full => dailyXArena.txt(v)
        case Daily => dailyX.txt(v)
        case Eastern if full => easternXArena.txt(v)
        case Eastern => easternX.txt(v)
        case Weekly if full => weeklyXArena.txt(v)
        case Weekly => weeklyX.txt(v)
        case Monthly if full => monthlyXArena.txt(v)
        case Monthly => monthlyX.txt(v)
        case Yearly if full => yearlyXArena.txt(v)
        case Yearly => yearlyX.txt(v)
        case Shield if full => xShieldArena.txt(v)
        case Shield => xShield.txt(v)
        case _ =>
          val n = s"${freq.name} $v"
          if full then xArena.txt(n) else n
