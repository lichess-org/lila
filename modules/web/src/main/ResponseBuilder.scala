package lila.web

import org.apache.pekko.stream.scaladsl.Source
import play.api.http.*
import play.api.libs.json.*
import play.api.mvc.*

import lila.memo.RateLimit.Limited
import lila.ui.Context
import lila.common.HTTPRequest

trait ResponseBuilder(using Executor)
    extends ControllerHelpers
    with ResponseWriter
    with ResponseHeaders
    with CtrlExtensions
    with CtrlErrors:

  export scalatags.Text.Frag

  given Conversion[Result, Fu[Result]] = fuccess(_)

  def pageCost(page: Int, step: Int = 3) = (page / step).atLeast(1)

  def rateLimitedMsg(using ctx: Context) =
    if !ctx.isAuth && HTTPRequest.isApiOrPgn(ctx.req)
    then "Use an oauth token to get more requests per minute."
    else "Too many requests. Try again later."

  def rateLimitedJson(using ctx: Context) = TooManyRequests(jsonError(rateLimitedMsg))

  val jsonOkBody = Json.obj("ok" -> true)
  val jsonOkResult = JsonOk(jsonOkBody)
  def jsonOkMsg(msg: String) = JsonOk(Json.obj("ok" -> msg))

  def JsonOk[A: Writes](body: A): Result = Ok(Json.toJson(body))
  def JsonOk[A: Writes](fua: Fu[A]): Fu[Result] = fua.map(JsonOk)
  def JsonOptionOk[A: Writes](fua: Fu[Option[A]]) = fua.map(_.fold(notFoundJson())(JsonOk))
  def JsonStrOk(str: JsonStr): Result = Ok(str).as(JSON)
  def JsonBadRequest(body: JsValue): Result = BadRequest(body).as(JSON)
  def JsonBadRequest(msg: String): Result = JsonBadRequest(jsonError(msg))
  def JsonLimited(limited: Limited): Result = TooManyRequests(Json.toJson(limited)).as(JSON)

  def strToNdJson(source: Source[String, ?]): Result =
    Ok.chunked(source).as(NDJSON).noProxyBuffer

  def jsToNdJson(source: Source[JsValue, ?]): Result =
    strToNdJson(ndJson.jsToString(source))

  def jsOptToNdJson(source: Source[Option[JsValue], ?]): Result =
    strToNdJson(ndJson.jsOptToString(source))

  def jsToNdJson(source: Seq[JsValue]): Result =
    Ok(source.map(Json.stringify).mkString("\n")).as(NDJSON)

  /* We roll our own action, as we don't want to compose play Actions. */
  def action[A](parser: BodyParser[A])(handler: Request[A] ?=> Fu[Result]): EssentialAction = new:
    import play.api.libs.streams.Accumulator
    import org.apache.pekko.util.ByteString
    def apply(rh: Req): Accumulator[ByteString, Result] =
      parser(rh).mapFuture:
        case Left(r) => fuccess(r)
        case Right(a) => handler(using Request(rh, a))

  def redirectWithQueryString(path: String)(using req: Req) =
    Redirect:
      path + req.rawQueryString.nonEmptyOption.so("?" + _)

  private val movedMap: Map[String, String] = Map(
    "yt" -> "https://youtube.com/@LichessDotOrg",
    "dmca" -> "https://docs.google.com/forms/d/e/1FAIpQLSdRVaJ6Wk2KHcrLcY0BxM7lTwYSQHDsY2DsGwbYoLUBo3ngfQ/viewform",
    "fishnet" -> "https://github.com/lichess-org/fishnet",
    "qa" -> "/faq",
    "help" -> "/contact",
    "support" -> "/contact",
    "donate" -> "/patron",
    "how-to-cheat" -> "/page/how-to-cheat"
  )
  def staticRedirect(key: String): Option[Fu[Result]] = movedMap.get(key).map(MovedPermanently(_))

  def MovedPermanently(call: Call): Result = MovedPermanently(call.url)
