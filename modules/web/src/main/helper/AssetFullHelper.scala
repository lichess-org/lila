package lila.web
package ui

import scalalib.json.SafeJsonStr

import lila.core.config.NetConfig
import lila.ui.ScalatagsTemplate.{ *, given }
import lila.ui.{ ContentSecurityPolicy, Context, Optionce, SvgHelper }

trait AssetFullHelper:
  self: lila.ui.AssetHelper & lila.ui.I18nHelper =>
  def netConfig: NetConfig
  def webSocketConfig: WebSocketConfig
  def manifest: AssetManifest
  def analyseEndpoints: lila.ui.AnalyseEndpoints

  def siteName: String =
    if netConfig.siteName == "localhost:9663" then "lichess.dev"
    else netConfig.siteName

  def assetVersion = lila.core.net.AssetVersion.current

  def assetFullUrl(path: String): Url = Url(s"$netBaseUrl/${assetPath(path)}")

  def assetPath(path: String): Path = Path:
    s"/assets/${manifest.hashed(path).getOrElse(s"_$assetVersion/$path")}"

  def inlineSvgIcon(name: String): Tag =
    manifest
      .svgIcon(name)
      .map(icon => SvgHelper.svgInline(icon.viewBox, icon.contents))
      .getOrElse(throw new IllegalArgumentException(s"Missing inline SVG icon: $name"))

  private val dataCssKey = attr("data-css-key")
  def cssTag(key: String): Frag =
    link(
      dataCssKey := key,
      href := staticAssetPath(s"css/${manifest.css(key)}"),
      rel := "stylesheet"
    )

  def jsonScript(json: SafeJsonStr)(using ctx: Context) =
    script(tpe := "application/json", id := ctx.seed)(json)

  def roundNvuiTag(using ctx: Context) = ctx.blind.option(Esm("round.nvui"))
  def cashTag: Frag = iifeModule("javascripts/vendor/cash.min.js")
  def chessgroundTag: Frag = script(tpe := "module", src := assetPath("npm/chessground.min.js"))

  def basicCsp(using ctx: Context): ContentSecurityPolicy =
    val secure = ctx.req.secure
    // ws csp also allows wss
    val sockets = webSocketConfig.csps.get().value.map(x => s"ws://$x")
    val localDev = secure.not.so(List("http://127.0.0.1:3000", "http://localhost:8666"))
    lila.web.ContentSecurityPolicy.page:
      sockets ::: analyseEndpoints.explorer :: analyseEndpoints.tablebase :: localDev

  def defaultCsp(using nonce: Optionce)(using Context): ContentSecurityPolicy =
    nonce.foldLeft(basicCsp)(_.withNonce(_))
