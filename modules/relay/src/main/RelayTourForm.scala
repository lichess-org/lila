package lila.relay

import chess.tiebreak.Tiebreak
import io.mola.galimatias.URL
import play.api.data.*
import play.api.data.Forms.*
import play.api.data.format.Formatter

import java.time.ZoneId

import lila.common.Form.{ cleanNonEmptyText, cleanText, formatter, into, typeIn, url }
import lila.core.net.Continent
import lila.core.perm.Granter
import lila.core.study.Visibility

final class RelayTourForm(langList: lila.core.i18n.LangList, groupForm: RelayGroupForm):

  import RelayTourForm.*
  import lila.study.StudyForm.given

  private given Formatter[Continent] =
    formatter.stringOptionFormatter(_.code, Continent.byCode.get)

  private val spotlightMapping =
    mapping(
      "enabled" -> boolean,
      "lang" -> langList.popularLanguagesForm.mapping,
      "title" -> optional(text),
      "continent" -> optional(typeIn(Continent.values.toSet))
    )(RelayTour.Spotlight.apply)(unapply)

  private val infoMapping = mapping(
    "format" -> optional(cleanText(maxLength = 80)),
    "tc" -> optional(cleanText(maxLength = 80)),
    "fideTC" -> optional(fideTCMapping),
    "location" -> optional(cleanText(maxLength = 80)),
    "timeZone" -> optional(lila.common.Form.timeZone.field),
    "players" -> optional(cleanText(maxLength = 120)),
    "website" -> optional(url.field),
    "standings" -> optional(url.field),
    "regulations" -> optional(url.field)
  )(RelayTour.Info.apply)(unapply)

  private val pinnedStreamMapping = mapping(
    "name" -> cleanNonEmptyText(maxLength = 100),
    "url" -> url.field
      .verifying("Invalid stream URL", url => RelayPinnedStream("", url, None).upstream.isDefined),
    "text" -> optional(cleanText(maxLength = 100))
  )(RelayPinnedStream.apply)(unapply)

  private val extraStreamMapping = mapping(
    "name" -> cleanNonEmptyText(maxLength = 100),
    "url" -> url.field
      .verifying("Invalid stream URL", url => RelayPinnedStream("", url, None).upstream.isDefined)
  )((name, url) => RelayPinnedStream(name, url, None))(s => Some((s.name, s.url)))

  // blank rows are submitted by the form and dropped here
  private val extraStreamsMapping: Mapping[List[RelayPinnedStream]] =
    list(optional(extraStreamMapping))
      .transform[List[RelayPinnedStream]](_.flatten, _.map(some))
      .verifying(s"At most $maxExtraStreams extra streams", _.sizeIs <= maxExtraStreams)

  private given Formatter[RelayTour.Tier] =
    formatter.intOptionFormatter[RelayTour.Tier](_.v, RelayTour.Tier.byV.get)

  private given Formatter[Tiebreak] =
    formatter.stringOptionFormatter(_.extendedCode, Tiebreak.preset.mapBy(_.extendedCode).get)

  private val tiebreaksMapping: Mapping[List[Tiebreak]] = list(optional(typeIn(Tiebreak.preset.toSet)))
    .transform[List[Tiebreak]](_.flatten, _.map(some))
    .verifying("Too many tiebreaks", _.sizeIs <= 5)

  val form = Form(
    mapping(
      "name" -> cleanText(minLength = 3, maxLength = 80).into[RelayTour.Name],
      "info" -> infoMapping,
      "markdown" -> optional(cleanText(maxLength = 20_000).into[Markdown]),
      "visibility" -> optional(typeIn(Visibility.values.toSet)),
      "tier" -> optional(typeIn(RelayTour.Tier.values.toSet)),
      "showScores" -> boolean,
      "showRatingDiffs" -> boolean,
      "tiebreaks" -> optional(tiebreaksMapping),
      "teamTable" -> boolean,
      "players" -> optional(
        of(using formatter.stringFormatter[RelayPlayersTextarea](_.sortedText, RelayPlayersTextarea(_)))
      ),
      "teams" -> optional(
        of(using formatter.stringFormatter[RelayTeamsTextarea](_.sortedText, RelayTeamsTextarea(_)))
      ),
      "showTeamScores" -> boolean,
      "spotlight" -> optional(spotlightMapping),
      "grouping" -> groupForm.mapping,
      "pinnedStream" -> optional(pinnedStreamMapping),
      "extraStreams" -> extraStreamsMapping,
      "note" -> optional(nonEmptyText(maxLength = 20_000)),
      "orphanWarn" -> boolean
    )(Data.apply)(unapply)
      .verifying(
        "Tiebreaks submitted without automatic scoring enabled",
        tour => tour.tiebreaks.forall(_ => tour.showScores)
      )
      .verifying(
        "Team scores can only be shown if team table is enabled",
        tour => !tour.showTeamScores || tour.teamTable
      )
  ).fill(Data.empty)

  def create = form

  def edit(t: RelayTour.WithGroupTours) = form.fill(makeData(t))

  private def makeData(tg: RelayTour.WithGroupTours) =
    import tg.*
    Data(
      name = tour.name,
      info = tour.info.copy(
        fideTC = tour.info.fideTCOrGuess.some,
        timeZone = tour.info.timeZoneOrDefault.some
      ),
      markup = tour.markup,
      visibility = tour.visibility.some,
      tier = tour.tier,
      showScores = tour.showScores,
      showRatingDiffs = tour.showRatingDiffs,
      tiebreaks = tour.tiebreaks,
      teamTable = tour.teamTable,
      players = tour.players,
      teams = tour.teams,
      showTeamScores = tour.showTeamScores,
      spotlight = tour.spotlight,
      grouping = groupForm.data(group),
      pinnedStream = tour.pinnedStream,
      extraStreams = tour.extraStreamList,
      note = tour.note,
      orphanWarn = tour.orphanWarn
    )

object RelayTourForm:

  import chess.FideTC
  given Formatter[FideTC] = formatter.stringFormatter(_.toString, FideTC.valueOf)
  val fideTCMapping: Mapping[FideTC] = typeIn(FideTC.values.toSet)

  val maxExtraStreams = 5

  case class Data(
      name: RelayTour.Name,
      info: RelayTour.Info,
      markup: Option[Markdown] = none,
      visibility: Option[Visibility] = none,
      tier: Option[RelayTour.Tier] = none,
      showScores: Boolean = true,
      showRatingDiffs: Boolean = true,
      tiebreaks: Option[List[Tiebreak]] = none,
      teamTable: Boolean = false,
      players: Option[RelayPlayersTextarea] = none,
      teams: Option[RelayTeamsTextarea] = none,
      showTeamScores: Boolean = false,
      spotlight: Option[RelayTour.Spotlight] = none,
      grouping: RelayGroupData = RelayGroupData.empty,
      pinnedStream: Option[RelayPinnedStream] = none,
      extraStreams: List[RelayPinnedStream] = Nil,
      note: Option[String] = none,
      orphanWarn: Boolean = true
  ):

    def update(tour: RelayTour)(using me: Me) =
      tour
        .copy(
          name = name,
          info = info,
          markup = markup,
          visibility = visibility.ifTrue(!tour.official || Granter(_.Relay)) | tour.visibility,
          tier = if Granter(_.Relay) then tier else tour.tier,
          showScores = showScores,
          showRatingDiffs = showRatingDiffs,
          tiebreaks = tiebreaks,
          teamTable = teamTable,
          players = players,
          teams = teams,
          showTeamScores = showTeamScores,
          spotlight = if Granter(_.StudyAdmin) then spotlight.filterNot(_.isEmpty) else tour.spotlight,
          pinnedStream = if Granter(_.RelayStream) then pinnedStream else tour.pinnedStream,
          extraStreams =
            if Granter(_.RelayStream) then extraStreams.some.filter(_.nonEmpty) else tour.extraStreams,
          note = note,
          orphanWarn = if Granter(_.StudyAdmin) then orphanWarn else tour.orphanWarn
        )
        .giveOfficialToBroadcasterIf(Granter(_.StudyAdmin))

    def make(using me: Me) =
      RelayTour(
        id = RelayTour.makeId,
        name = name,
        info = info,
        markup = markup,
        ownerIds = NonEmptyList.one(me),
        visibility = visibility | Visibility.public,
        tier = tier.ifTrue(Granter(_.Relay)),
        active = false,
        live = none,
        createdAt = nowInstant,
        syncedAt = none,
        showScores = showScores,
        showRatingDiffs = showRatingDiffs,
        showTeamScores = showTeamScores,
        tiebreaks = tiebreaks,
        teamTable = teamTable,
        players = players,
        teams = teams,
        spotlight = spotlight.filterNot(_.isEmpty).ifTrue(Granter(_.StudyAdmin)),
        pinnedStream = pinnedStream.ifTrue(Granter(_.RelayStream)),
        extraStreams = extraStreams.some.filter(_.nonEmpty).ifTrue(Granter(_.RelayStream)),
        note = note,
        orphanWarn = orphanWarn || !Granter(_.StudyAdmin)
      ).giveOfficialToBroadcasterIf(Granter(_.StudyAdmin))

  object Data:

    val empty = Data(
      RelayTour.Name(""),
      RelayTour.Info(none, none, none, none, ZoneId.systemDefault.some, none, none, none, none)
    )
