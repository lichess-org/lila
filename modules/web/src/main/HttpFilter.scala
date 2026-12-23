package lila.web

import org.apache.pekko.stream.Materializer
import play.api.http.Status.*
import play.api.mvc.*

import lila.common.{ ClientName, HTTPRequest }
import lila.core.config.NetConfig
import lila.core.net.{ Origin, LichessMobileUa }

final class HttpFilter(
    net: NetConfig,
    mode: play.api.Mode,
    parseMobileUa: Req => Option[LichessMobileUa]
)(using val mat: Materializer, scheduler: Scheduler)(using Executor)
    extends Filter
    with ResponseHeaders:

  import HttpFilter.*

  def apply(handle: Req => Fu[Result])(req: Req): Fu[Result] =
    if HTTPRequest.isAssets(req) then serveAssets(handle(req))
    else
      val startTime = nowMillis
      redirectWrongDomain(req)
        .map(fuccess)
        .getOrElse:
          val lilaReq = toLilaReq(using req)
          WarmupFilter(lilaReq).getOrElse:
            handle(lilaReq).map: result =>
              monitoring(lilaReq, startTime):
                addContextualResponseHeaders(lilaReq):
                  addEmbedderPolicyHeaders(lilaReq):
                    result

  private def toLilaReq(using req: Req) =
    val clientName =
      import ClientName.*
      if HTTPRequest.isXhr(req) then if HTTPRequest.isLichobile then lichobile else xhr
      else if HTTPRequest.isLichessMobile then mobile
      else if req.headers.get("X-Crawler").contains("1") then crawler
      else if looksLikePlayBot(req) then playbot
      else if crawlerMatcher(req) then crawler
      else if req.path.startsWith("/fishnet/") then fishnet
      else browser
    req.addAttr(ClientName.reqAttr, clientName)

  private object WarmupFilter:
    private var justBooted = mode.isProd
    scheduler.scheduleOnce(20.seconds):
      logger.info("WarmupFilter: now accepting all requests")
      justBooted = false
    private val response = fuccess(Results.ServiceUnavailable("Please retry in a few seconds"))
    private val actions = Set(
      "Account.info",
      "User.redirect",
      "Api.crosstable",
      "Main.playerCount",
      "Tournament.featured",
      "Game.apiExportByUser",
      "Push.mobileRegister",
      "Api.cloudEval",
      "User.autocomplete"
    )
    def apply(req: Req): Option[Fu[Result]] =
      val reject = justBooted && {
        actions(HTTPRequest.actionName(req)) ||
        req.path.startsWith("/api/bot/") ||
        !ClientName(req).isHuman
      }
      Option.when(reject)(response)

  private val crawlerMatcher = HTTPRequest.UaMatcher:
    // spiders/crawlers
    """bot/|Bot/|""" +
      """bnf.fr_bot|Qwantbot|Googlebot|GoogleOther|AdsBot|Google-Read-Aloud|BingPreview|facebookexternalhit|meta-externalagent|SemrushBot|AhrefsBot|PetalBot|Applebot|YandexBot|YandexAdNet|YandexImages|YandexRenderResourcesBot|Twitterbot|Bluesky|Baiduspider|Amazonbot|Bytespider|yacybot|ImagesiftBot|ChatGLM-Spider|YisouSpider|Yeti/|DataForSeoBot|ChatGPT|openai\.com|anthropic\.com|anthropic\.ai|TikTokSpider|MJ12bot|SeznamBot|Mwmbl|DotBot|IABot|rednote-websearch-bot|kagi-fetcher|kagibot|Bravebot|SofyaBot|SearchBot|AdsBot|Diffbot|CCBot|Claude-Web|Google-Extended|Google-CloudVertexBot|omgili|cohere-ai|MistralAI-Training|Awario|QualifiedBot|Cotoyogi|ICC-Crawler|atlassian-bot|FishBot|BorderxBot|NavuBot|WARDBot|magpie-crawler|KimiBot|CitibotSiteCrawler""" +
      // apps and servers that load previews
      """|Discordbot|WhatsApp|ShareExtension""" +
      // http libs
      """|HeadlessChrome|okhttp|axios|undici|wget|curl|python-requests|aiohttp|commons-httpclient|python-urllib|python-httpx|Nessus|imroc/req"""

  private def looksLikePlayBot(req: Req) =
    val ua = HTTPRequest.userAgent(req).value
    ua.startsWith("lichess-bot/") ||
    ua.startsWith("maia-bot/") ||
    ua.startsWith("BotLi/")

  private def monitoring(req: Req, startTime: Long)(result: Result) =
    val actionName = HTTPRequest.actionName(req)
    val reqTime = nowMillis - startTime
    val statusCode = result.header.status
    val mobile = parseMobileUa(req)
    val client = ClientName(req)
    lila.mon.http.count(actionName, client.name, req.method, statusCode).increment()
    lila.mon.http.time(actionName).record(reqTime)
    if net.logRequests then logger.info(s"$statusCode $client $req $actionName ${reqTime}ms")
    mobile.foreach(lila.mon.http.mobileCount(actionName, _))
    apiAgent(req, client)
      .filter(agentFreq.apply)
      .foreach: agent =>
        lila.mon.http.apiAgentCount(actionName, agent).increment()
    result

  private val agentFreq = scalalib.cache.FrequencyThreshold[String](50, 1.hour)

  private def serveAssets(res: Fu[Result]) =
    res.dmap:
      _.withHeaders(assetsHeaders*)

  private def redirectWrongDomain(req: Req): Option[Result] = {
    req.host != net.domain.value &&
    HTTPRequest.isRedirectable(using req) &&
    !isProgrammatic(req) &&
    // asset request, don't redirect
    !HTTPRequest.hasFileExtension(req)
  }.option(Results.MovedPermanently(s"http${if req.secure then "s" else ""}://${net.domain}${req.uri}"))

  private def addContextualResponseHeaders(req: Req)(result: Result) =
    if HTTPRequest.isApiOrApp(req)
    then result.withHeaders(headersForApiOrApp(using req)*)
    else if result.header.status == OK
    then result.withHeaders(permissionsPolicyHeader)
    else result

  private def addEmbedderPolicyHeaders(req: Req)(result: Result) =
    if result.header.status != NO_CONTENT
      && !crossOriginPolicy.isSet(result)
      && crossOriginPolicy.supportsCredentiallessIFrames(req)
    then result.withHeaders(crossOriginPolicy.credentialless*)
    else result

private object HttpFilter:

  import scalalib.net.UserAgent

  private def logger = lila.log("http")

  def apiAgent(req: Req, client: ClientName): Option[String] =
    val isApiAgent = !client.isMobile && !client.isLichobile && HTTPRequest.isApiOrPgn(req)
    isApiAgent.option:
      val ua = apiAgentFromUa(HTTPRequest.userAgent(req))
      (ua == "mozilla").so(HTTPRequest.origin(req).map(apiAgentFromOrigin)) | ua

  private def apiAgentFromUa(ua: UserAgent): String = apiAgent(ua.value)

  private def apiAgentFromOrigin(o: Origin): String = apiAgent(o.value.replaceFirst("^https?://", ""))

  def apiAgent(str: String) = str
    .dropWhile(!_.isLetterOrDigit)
    .takeWhile(c => c.isLetterOrDigit || " -_.".contains(c))
    .filterNot(_.isDigit)
    .trim
    .toLowerCase
    .nonEmptyOption | "-"

  def isProgrammatic(req: Req) =
    HTTPRequest.isXhr(req) ||
      ClientName(req).isFishnet ||
      HTTPRequest.isApi(req) ||
      HTTPRequest.accepts(req).exists(_.startsWith("application/vnd.lichess.v")) ||
      req.path.startsWith("/prometheus-metrics/")
