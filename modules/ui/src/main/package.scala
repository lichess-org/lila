package lila.ui

import play.api.libs.json.{ Json, JsValue }
import scalatags.Text.all.Frag
import scalalib.json.SafeJsonStr
import scalalib.json.Json.safeStringify

import lila.core.i18n.I18nKey
import lila.core.perf.{ KeyedPerf, UserPerfs }

export lila.core.lilaism.Lilaism.{ *, given }

trait RatingApi:
  val toNameKey: PerfKey => I18nKey
  val toDescKey: PerfKey => I18nKey
  val toIcon: PerfKey => Icon
  val bestRated: UserPerfs => Option[KeyedPerf]
  val dubiousPuzzle: UserPerfs => Boolean

case class PageModule(name: String, data: SafeJsonStr)
object PageModule:
  def apply(name: String, data: JsValue): PageModule = PageModule(name, safeStringify(data))
case class Esm(key: String, init: WithNonce[Frag] = _ => ScalatagsExtensions.emptyFrag)
type EsmList = List[Option[Esm]]

final class AnalyseEndpoints(
    val explorer: String,
    val tablebase: String,
    val externalEngine: String
):
  def json(using ctx: Context) =
    Json.obj(
      "explorer" -> Json.obj(
        "endpoint" -> explorer,
        "tablebaseEndpoint" -> tablebase,
        "showRatings" -> ctx.pref.showRatings
      ),
      "externalEngineEndpoint" -> externalEngine
    )

type SiteMessage = (title: String, back: Option[String], icon: Option[Icon]) => Page
