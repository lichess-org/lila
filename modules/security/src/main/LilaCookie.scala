package lila
package security

import play.api.mvc.*
import scalalib.SecureRandom

import lila.core.config.{ NetConfig, NetDomain }
import lila.core.id.SessionId
import lila.core.security.LilaCookie

final class LilaCookie(baker: SessionCookieBaker, config: NetConfig) extends lila.core.security.LilaCookie:

  private val cookieDomain = config.domain.value.split(":").head

  def generateSessionId(): SessionId = SessionId(SecureRandom.nextString(22))

  // def session(name: String, value: String, remember: Boolean = true)(using Req): Cookie =
  //   withSession(remember):
  //     _ + (name -> value)
  //
  // def newSession(using Req): Cookie =
  //   withSession(remember = false)(_ => new Session)

  def withSession(andRemember: Option[Boolean] = None)(op: Session => Session)(using req: Req): Cookie =
    val session = op:
      val s1 = op(req.session)
      val s2 = ensureSessionId(s1, none)
      andRemember.fold(s2):
        if _ then s2 - LilaCookie.noRemember
        else s1 + (LilaCookie.noRemember -> "1")
    sessionToCookie(op(session))

  // only keep sessionId and noRemember
  def withNewSession(op: Session => Session = identity)(using req: Req): Cookie =
    withSession(): old =>
      val s1 = new Session
      val s2 = s1 + (LilaCookie.sessionIdKey -> (LilaCookie.sessionId(old) | generateSessionId()).value)
      val s3 = if isRememberMe(old) then s2 else s2 + (LilaCookie.noRemember -> "1")
      op(s3)

  def ensureSessionId(session: Session, sessionId: Option[SessionId]): Session =
    if session.data.contains(LilaCookie.sessionIdKey) then session
    else session + (LilaCookie.sessionIdKey -> sessionId.getOrElse(generateSessionId()).value)

  def sessionToCookie(session: Session): Cookie =
    cookie(
      baker.COOKIE_NAME,
      baker.encode(baker.serialize(session)),
      Option.unless(isRememberMe(session))(0)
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

  def isRememberMe(req: Req): Boolean = isRememberMe(req.session)
  def isRememberMe(session: Session): Boolean = !session.get(LilaCookie.noRemember).has("1")

  def ensure(res: Result)(using req: Req): Result =
    if LilaCookie.sessionId(req).isDefined then res
    else res.withCookies(withSession(none)(identity))

  def ensureAndGet(res: SessionId => Fu[Result])(using req: Req)(using Executor): Fu[Result] =
    LilaCookie.sessionId(req) match
      case Some(sessionId) => res(sessionId)
      case None =>
        val sessionId = generateSessionId()
        res(sessionId).map:
          _.withCookies(sessionToCookie(ensureSessionId(req.session, sessionId.some)))
