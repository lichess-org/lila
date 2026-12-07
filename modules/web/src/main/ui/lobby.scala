package lila.web
package ui

import lila.core.i18n.Translate
import lila.ui.*
import lila.ui.ScalatagsTemplate.{ *, given }
import lila.core.i18n.I18nKey as trans

object lobby:

  def page(siteName: String)(using Translate) =
    Page("")
      .copy(fullTitle = s"$siteName • ${trans.site.freeOnlineChess.txt()}".some)
      .i18n(_.variant)
      .css("lobby")
      .hrefLangs(lila.ui.LangPath("/"))

  val app = div(cls := "lobby__app")(
    div(cls := "tabs-horiz")(span(nbsp)),
    div(cls := "lobby__app__content lpools")
  )

  def showUnreadLichessMessage(using Translate) =
    nopeInfo(
      cls := "unread-lichess-message",
      p(trans.site.showUnreadLichessMessage()),
      p:
        a(cls := "button button-fat", href := routes.Msg.convo(UserId.lichess)):
          trans.site.readTheMessage()
    )

  def nopeInfo(content: Modifier*) =
    frag(
      div(cls := "lobby__app"),
      div(cls := "lobby__nope"):
        st.section(cls := "lobby__app__content")(content)
    )

  def currentGameInfo(pov: Pov, opponent: String)(using Translate) =
    lobby.nopeInfo(
      h1(trans.site.hangOn()),
      p(trans.site.gameInProgress(strong(opponent))),
      br,
      br,
      a(
        cls := "text button button-fat",
        dataIcon := Icon.PlayTriangle,
        href := routes.Round.player(pov.fullId)
      )(
        trans.site.joinTheGame()
      ),
      br,
      br,
      "or",
      br,
      br,
      form(method := "post", action := routes.Round.resign(pov.fullId))(
        button(cls := "text button button-red", dataIcon := Icon.X):
          if pov.game.abortableByUser then trans.site.abortTheGame() else trans.site.resignTheGame()
      ),
      br,
      p(trans.site.youCantStartNewGame())
    )

  def playbanInfo(endsAt: Frag)(using Translate) =
    lobby.nopeInfo(
      h1(trans.site.sorry()),
      p(trans.site.weHadToTimeYouOutForAWhile()),
      p(strong(endsAt)),
      h2(trans.site.why()),
      p(
        trans.site.pleasantChessExperience(),
        br,
        trans.site.goodPractice(),
        br,
        trans.site.potentialProblem()
      ),
      h2(trans.site.howToAvoidThis()),
      ul(
        li(trans.site.playEveryGame()),
        li(trans.site.tryToWin()),
        li(trans.site.resignLostGames())
      ),
      p(
        trans.site.temporaryInconvenience(),
        br,
        trans.site.wishYouGreatGames(),
        br,
        trans.site.thankYouForReading()
      )
    )

  def table(using Translate) =
    div(cls := "lobby__table")(
      div(cls := "lobby__start")(
        button(cls := "button button-metal lobby__start__button lobby__start__button--friend")(
          trans.site.challengeAFriend()
        ),
        button(cls := "button button-metal lobby__start__button lobby__start__button--ai")(
          trans.site.playAgainstComputer()
        )
      )
    )

  def legalLinks(using Translate) =
    div(cls := "lobby__legal")(
      a(href := "/terms-of-service")(trans.site.termsOfService()),
      a(href := "/privacy")(trans.site.privacy()),
      a(href := "/source")(trans.site.sourceCode())
    )

  def tournaments(tours: Frag)(using ctx: Context)(using Translate) =
    ctx.noBot.option:
      div(cls := "lobby__tournaments")(
        div(cls := "lobby__tournaments lobby__box")(
          a(cls := "lobby__box__top", href := routes.Tournament.home)(
            h2(cls := "title text", dataIcon := Icon.Trophy)(trans.site.openTournaments()),
            span(cls := "more")(trans.site.more(), " »")
          ),
          div(cls := "lobby__box__content")(tours)
        )
      )

  private val sparkle = raw:
    """<svg class="lobby__support-link__sparkle" viewBox="0 0 48 48" aria-hidden="true"><path d="M20 10Q23.06 23.94 37 27Q23.06 30.06 20 44Q16.94 30.06 3 27Q16.94 23.94 20 10ZM39 2.5Q40.35 8.65 46.5 10Q40.35 11.35 39 17.5Q37.65 11.35 31.5 10Q37.65 8.65 39 2.5ZM39 35Q39.9 39.1 44 40Q39.9 40.9 39 45Q38.1 40.9 34 40Q38.1 39.1 39 35Z" fill="currentColor"/></svg>"""

  def recapLink(year: Int)(using Translate) =
    a(cls := "lobby__support-link lobby__support-link--recap", href := routes.Recap.home)(
      sparkle,
      span(cls := "lobby__support-link__text")(
        strong(trans.recap.homepageTitle()),
        span(trans.recap.recapReady(year))
      )
    )
