package lila.core

import play.api.mvc.{ RequestHeader, Result }
import play.api.i18n.Lang
import lila.core.user.Me

trait Context:
  val req: RequestHeader
  val lang: Lang
  def me: Option[Me]
  def userIs(f: Me => Boolean): Boolean = me.exists(f)

object Context:
  given (using ctx: Context): Option[Me] = ctx.me

object limit:

  type FuResult = Fu[Result]
  type WithCtx[C <: Context] = C ?=> FuResult
  type CtxDefault = WithCtx
  type CtxCompute = WithCtx
  type CtxResult = WithCtx
  type Cost = Int

  type ReqLimiterReady[C <: Context] = Cost => CtxCompute[C] => CtxResult[C]
  type ReqLimiter[C <: Context] = CtxDefault[C] => ReqLimiterReady[C]
