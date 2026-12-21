package lila.core

import play.api.mvc.{ RequestHeader, Result }
import play.api.i18n.Lang
import lila.core.user.Me

trait Context:
  val req: RequestHeader
  val lang: Lang
  def me: Option[Me]
  def userIs(f: Me => Boolean): Boolean = me.exists(f)

object limit:

  type FuResult = Fu[Result]
  type Cost = Int

  type ReqLimiter = (Cost, => FuResult) => (=> FuResult) => Context ?=> FuResult
