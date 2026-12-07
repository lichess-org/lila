package views

import play.api.libs.json.Json

import lila.app.UiEnv.{ *, given }
import lila.app.mashup.Preload.Homepage
import lila.core.perf.UserWithPerfs
import lila.web.ui.lobby

def home(homepage: Homepage)(using ctx: Context) =
  import homepage.*
  lobby
    .page(siteName)
    .js(
      PageModule(
        "lobby",
        Json
          .obj(
            "data" -> data,
            "showRatings" -> ctx.pref.showRatings
          )
          .add("hasUnreadLichessMessage", hasUnreadLichessMessage)
          .add("playban", playban.map(lila.playban.TempBan.lobbyJson))
      )
    )
    .graph(
      OpenGraph(
        image = assetFullUrl("logo/taktikon-favicon-512.png").some,
        title = "Тактикон — шахматы онлайн",
        url = netBaseUrl.into(Url),
        description = trans.site.siteDescription.txt()
      )
    ):
      given Option[UserWithPerfs] = homepage.me
      main(
        cls := List(
          "lobby" -> true,
          "lobby-nope" -> (playban.isDefined || currentGame.isDefined || homepage.hasUnreadLichessMessage)
        )
      )(
        div(cls := "lobby__side")(
          ctx.blind.option(h2(trans.site.tournaments())),
          div(cls := "lobby__spotlights"):
            ctx.noBot.option:
              frag(
                lila.tournament.Spotlight.select(tours, 3).map(views.tournament.list.homepageSpotlight(_)),
                swiss.map(views.swiss.ui.homepageSpotlight)
              )
        ),
        currentGame
          .map(c => lobby.currentGameInfo(c.pov, c.opponent))
          .orElse:
            hasUnreadLichessMessage.option(lobby.showUnreadLichessMessage)
          .orElse:
            playban.map(ban => lobby.playbanInfo(timeRemaining(ban.endsAt)))
          .getOrElse:
            if ctx.blind then views.round.ui.blindLobby(blindGames) else lobby.app
        ,
        lobby.table,
        div(cls := "lobby__puzzle")(
          puzzle.map(p => views.puzzle.bits.dailyLink(p)())
        ),
        lobby.tournaments(views.tournament.ui.enterable(tours)),
        lobby.legalLinks
      )
