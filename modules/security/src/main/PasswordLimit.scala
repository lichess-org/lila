package lila.security

import play.api.mvc.Result

import lila.core.email.UserIdOrEmail
import lila.memo.RateLimit
import lila.ui.Context
import lila.common.HTTPRequest

final class PasswordLimit(hasher: PasswordHasher, ipTrust: IpTrust)(using
    Executor,
    lila.core.config.RateLimit
):

  def login(data: LoginForm, limited: => Fu[Result])(
      run: RateLimit.Charge => Fu[Result]
  )(using req: Req): Fu[Result] =
    passwordCost(req).flatMap: cost =>
      hasher.rateLimit[Result](limited, ipCost = cost.toInt)(data.username.normalize, req)(run)

  def hasher(limited: => Fu[Result])(run: => Fu[Result])(using me: Me, ctx: Context): Fu[Result] =
    passwordCost(ctx.req).flatMap: cost =>
      hasher.rateLimit[Result](
        limited,
        ipCost = cost.toInt
      )(me.userId.into(UserIdOrEmail), ctx.req)(_ => run)

  private def passwordCost(req: Req): Fu[Float] =
    ipTrust.rateLimitCostFactor(req, _.proxyMultiplier(if HTTPRequest.ipTier(req).yes then 1 else 2))
