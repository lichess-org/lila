package lila.security

import play.api.i18n.Lang
import play.api.mvc.{ Cookie, Session }
import scalatags.Text.all.*

import lila.core.config.*
import lila.core.i18n.I18nKey.emails as trans
import lila.core.net.IpAddress
import lila.mailer.Mailer
import lila.memo.RateLimit
import lila.user.{ User, UserRepo }

final class PasswordReset(
    mailer: Mailer,
    userRepo: UserRepo,
    routeUrl: RouteUrl,
    tokenerSecret: Secret
)(using Executor, lila.core.i18n.Translator, lila.core.config.RateLimit):

  import Mailer.html.*

  private val linkLifetime = 10.minutes

  def send(user: User, email: EmailAddress)(using lang: Lang): Funit =
    tokener.make(user.id).flatMap { token =>
      lila.mon.email.send.resetPassword.increment()
      val url = routeUrl(routes.Auth.passwordResetConfirm(token))
      val expiry = trans.passwordReset_linkExpires.pluralSameTxt(linkLifetime.toMinutes)
      mailer.sendOrFail:
        Mailer.Message(
          to = email,
          subject = trans.passwordReset_subject.txt(user.username),
          text = Mailer.txt.addServiceNote(s"""
${trans.passwordReset_intro.txt()}

${trans.passwordReset_clickOrIgnore.txt()}

$url

${trans.common_linkNotWorking.txt()}

$expiry"""),
          htmlBody = emailMessage(
            pDesc(trans.passwordReset_intro()),
            p(trans.passwordReset_clickOrIgnore()),
            potentialAction(metaName("Reset password"), Mailer.html.url(url)),
            p(expiry),
            serviceNote
          ).some
        )
    }

  def confirm(token: String): Fu[Option[User]] =
    tokener
      .read(token)
      .flatMapz(userRepo.notForeverClosedById)
      .recover:
        case _: reactivemongo.api.bson.exceptions.BSONValueNotFoundException => none

  val limiter: RateLimit.RateLimiter[(EmailAddress, IpAddress)] = RateLimit.combine(
    RateLimit[EmailAddress](credits = 3, duration = 1.day, limiterKey = "password.reset.email"),
    RateLimit[IpAddress](credits = 20, duration = 1.day, limiterKey = "password.reset.ip")
  )

  private val tokener = StringToken.withLifetimeAndFutureValue[UserId](
    secret = tokenerSecret,
    lifetime = linkLifetime,
    getCurrentValue = id =>
      for
        hash <- userRepo.getPasswordHash(id)
        email <- userRepo.email(id)
      yield ~hash + email.so(_.value)
  )

object PasswordReset:

  object cookie:

    private val name = "email_pw_reset"

    def get(using req: Req): Option[EmailAddress] =
      EmailAddress.from(req.session.get(name))

    def set(lilaCookie: LilaCookie, email: EmailAddress)(using Req): Cookie =
      lilaCookie.withSession(remember = false): _ =>
        Session.emptyCookie + (name -> email.value)
