package lila.racer
package ui

import play.api.libs.json.*

import lila.core.id.CmsPageKey
import lila.ui.*
import lila.ui.ScalatagsTemplate.{ *, given }

final class RacerUi(helpers: Helpers):
  import helpers.{ *, given }
  import trans.storm as s

  def home(using Context) =
    Page("Puzzle Racer")
      .css("racer.home")
      .hrefLangs(LangPath(routes.Racer.home)):
        main(cls := "page page-small racer-home box box-pad")(
          h1(cls := "box__top")("Puzzle Racer"),
          div(cls := "racer-home__buttons")(
            postForm(cls := "racer-home__lobby", action := routes.Racer.lobby)(
              submitButton(cls := "button button-fat")(
                carIcon(1),
                s.joinPublicRace()
              )
            ),
            postForm(cls := "racer-home__create", action := routes.Racer.create)(
              submitButton(cls := "button button-fat")(
                carIcon(0),
                s.raceYourFriends()
              )
            ),
            postForm(cls := "racer-home__practice", action := routes.Racer.practice)(
              submitButton(cls := "button button-fat")(
                carIcon(2),
                trans.site.practice()
              )
            )
          ),
          div(cls := "racer-home__about")(
            a(href := routes.Cms.lonePage(CmsPageKey("racer")))(trans.site.aboutX("Puzzle Racer"))
          )
        )

  def show(data: JsObject) =
    Page("Puzzle Racer")
      .css("racer")
      .i18n(_.storm)
      .js(PageModule("racer", data))
      .flag(_.zoom)
      .flag(_.zen):
        main(
          div(cls := "racer racer-app racer--play")(
            div(cls := "racer__board main-board"),
            div(cls := "racer__side")
          )
        )

  private def carIcon(index: Int) =
    span(cls := s"car vehicle$index")(
      svgUse(assetPath(s"images/racer/car-$index.svg"), "icon")(cls := "car__body"),
      boostSvg
    )

  private val boostSvg = svgUse(assetPath("images/racer/car-boost.svg"), "icon")(cls := "car__boost")

  private def svgUse(src: Path, id: String, color: Option[String] = None): Tag =
    svgTag(
      widthA := "1em",
      heightA := "1em",
      aria.hidden := "true",
      tabindex := "-1",
      color.map(attr("color") := _)
    )(
      tag("use")(
        href := s"$src#$id",
        widthA := "100%",
        heightA := "100%"
      )
    )
