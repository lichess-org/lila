package lila.security

import com.roundeights.hasher.Algo
import play.api.ConfigLoader
import play.api.data.Forms.*
import play.api.data.{ Form, FormBinding }
import play.api.libs.json.*
import play.api.libs.ws.DefaultBodyWritables.*
import play.api.libs.ws.JsonBodyReadables.*
import play.api.libs.ws.StandaloneWSClient
import scalalib.Iso

import lila.common.autoconfig.*
import lila.common.config.given
import lila.common.{ ClientName, HTTPRequest }
import lila.core.config.*
import lila.core.security.TurnstilePublicConfig

trait Turnstile:

  protected def verify(response: String)(using Req): Fu[Turnstile.Result]

  def verify()(using req: play.api.mvc.Request[?])(using FormBinding, Executor): Fu[Boolean] =
    verify(~Turnstile.form.bindFromRequest().value.flatten).map: result =>
      Turnstile.monitor(result)
      result.ok

object Turnstile:

  enum Result(val ok: Boolean):
    case Valid extends Result(true)
    case CookieSkip extends Result(true)
    case Disabled extends Result(true)
    case Missing extends Result(false)
    case InvalidDomain extends Result(false)
    case Fail extends Result(false)
    case InvalidResponse extends Result(false)
    case UnknownResponse extends Result(false)
    case CfError extends Result(true)
    case NetError extends Result(true)

  val field = "cf-turnstile-response" -> optional(nonEmptyText)
  val form = Form(single(field))

  private[security] def monitor(result: Result)(using req: Req) =
    lila.mon.security.turnstile
      .hit(
        client = ClientName(req).toString,
        action = HTTPRequest.actionName(req),
        result = result.toString
      )
      .increment()

  private[security] case class Config(
      @ConfigName("site_key") siteKey: String,
      @ConfigName("secret_key") secretKey: Secret,
      enabled: Boolean
  ):
    def public = TurnstilePublicConfig(siteKey, enabled)
  private[security] given ConfigLoader[Config] = AutoConfig.loader[Config]

final class TurnstileSkip extends Turnstile:

  protected def verify(response: String)(using req: Req) = fuccess(Turnstile.Result.Disabled)

// Don't require a second captcha check for 2fa
final class TurnstileCookie(lilaCookie: LilaCookie, secret: Secret)(using Executor):
  private type Token = String
  private val name = "tts"
  private val ttl = 600
  private given Iso[String, Token] = Iso(identity, identity)
  private val tokener = StringToken.withLifetime[Token](secret, 600.seconds)
  def create(login: LoginForm) =
    for token <- tokener.make(serialize(login))
    yield lilaCookie.cookie(name, token, maxAge = ttl.some, httpOnly = true.some)
  def test(login: LoginForm)(using Req): Fu[Boolean] =
    readFromReq.so: token =>
      val ok = tokener.read(token).map(_.contains(serialize(login)))
      ok.addEffect: ok =>
        if ok then Turnstile.monitor(Turnstile.Result.CookieSkip)
  private def serialize(login: LoginForm) =
    val msg = s"turnstile|${login.username.value.length}|${login.username}|${login.password.value}"
    Algo.hmac(secret.value).sha256(msg).hex.take(16)
  private def readFromReq(using req: Req): Option[Token] = req.cookies.get(name).map(_.value)

final class TurnstileReal(
    ws: StandaloneWSClient,
    netDomain: NetDomain,
    config: Turnstile.Config
)(using Executor)
    extends Turnstile:

  import Turnstile.Result

  private case class GoodResponse(success: Boolean, hostname: String)
  private given Reads[GoodResponse] = Json.reads[GoodResponse]

  private case class BadResponse(`error-codes`: List[String], success: Boolean):
    def missingInput = `error-codes` contains "missing-input-response"
    def invalidInput = `error-codes` contains "invalid-input-response"
  private given Reads[BadResponse] = Json.reads[BadResponse]

  protected def verify(response: String)(using req: Req): Fu[Result] =
    given Conversion[Result, Fu[Result]] = fuccess
    def logInfo(msg: String) = logger.info(s"turnstile $msg ${HTTPRequest.print}")
    if response.isEmpty then Result.Missing
    else
      ws.url("https://challenges.cloudflare.com/turnstile/v0/siteverify")
        .post:
          Map(
            "secret" -> config.secretKey.value,
            "response" -> response,
            "remoteip" -> HTTPRequest.ipAddress(req).value,
            "sitekey" -> config.siteKey
          )
        .flatMap:
          case res if res.status == 200 =>
            res.body[JsValue].validate[GoodResponse] match
              case JsSuccess(res, _) =>
                if res.hostname != netDomain.value then Result.InvalidDomain
                else if res.success then Result.Valid
                else
                  logInfo("fail")
                  Result.Fail
              case JsError(_) =>
                res.body[JsValue].validate[BadResponse].asOpt match
                  case Some(bad) if bad.missingInput => Result.Missing
                  case Some(bad) if bad.invalidInput => Result.InvalidResponse
                  case Some(bad) => if bad.success then Result.Valid else Result.Fail
                  case None =>
                    logInfo(s"error ${res.body.toString.take(400)}")
                    Result.UnknownResponse
          case res =>
            logInfo(s"cf error ${res.body.toString.take(400)}")
            Result.CfError
        .recover:
          case e =>
            logInfo(s"net error ${e.getMessage}")
            Result.NetError
