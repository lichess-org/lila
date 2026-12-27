package lila
package security

import play.api.mvc.*
import scalalib.SecureRandom

import lila.core.config.{ NetConfig, NetDomain }
import lila.core.id.SessionId
import lila.core.security.LilaCookie

final class LilaCookie(baker: SessionCookieBaker, config: NetConfig) extends lila.core.security.LilaCookie:

  private val cookieDomain = config.domain.value.split(":").head

  def makeSessionId(using Req): Cookie = session(LilaCookie.sessionId, generateSessionId().value)

  def generateSessionId(): SessionId = SessionId(SecureRandom.nextString(22))

  def session(name: String, value: String, remember: Boolean = true)(using Req): Cookie =
    withSession(remember):
      _ + (name -> value)

  def newSession(using Req): Cookie =
    withSession(remember = false)(_ => Session.emptyCookie)

  def withPreferences(entries: (String, String)*)(using req: Req): Cookie =
    withSession(isRememberMe(req)): fresh =>
      // Keep the sid that owns pending anonymous challenges and lobby offers.
      val session = if req.session.data.contains(LilaCookie.sessionId) then req.session else fresh
      entries.foldLeft(session)(_ + _)

  def withSession(remember: Boolean)(op: Session => Session)(using req: Req): Cookie =
    cookie(
      baker.COOKIE_NAME,
      baker.encode:
        baker.serialize:
          op:
            val withRemember =
              if remember then req.session - LilaCookie.noRemember
              else req.session + (LilaCookie.noRemember -> "1")
            withRemember + (LilaCookie.sessionId -> generateSessionId().value)
      ,
      Option.unless(remember)(0)
    )

  def cookie(
      name: String,
      value: String,
      maxAge: Option[Int] = None,
      httpOnly: Option[Boolean] = None
  ): Cookie =
    Cookie(
      name,
      value,
      maxAge = if maxAge.has(0) then none else maxAge.orElse(baker.maxAge).orElse(86400.some),
      path = "/",
      domain = cookieDomain.some,
      secure = config.baseUrl.value.startsWith("https:"),
      httpOnly = httpOnly | baker.httpOnly,
      sameSite = Cookie.SameSite.Lax.some
    )

  def isRememberMe(req: Req) = !req.session.get(LilaCookie.noRemember).has("1")

  def ensure(res: Result)(using req: Req): Result =
    if req.session.data.contains(LilaCookie.sessionId) then res
    else res.withCookies(makeSessionId(using req))

  def ensureAndGet(res: SessionId => Fu[Result])(using req: Req)(using Executor): Fu[Result] =
    LilaCookie.sid(req) match
      case Some(sessionId) => res(sessionId)
      case None =>
        val sid = generateSessionId()
        res(sid).map:
          _.withCookies(session(LilaCookie.sessionId, sid.value)(using req))
