package lila.core
package msg

import lila.core.data.Url
import lila.core.userId.UserId

enum PostResult:
  case Success, Invalid, Limited, Bounced

case class MsgPreset(name: String, text: String, mustRead: Boolean)

case class SystemMsg(userId: UserId, text: String, mustRead: Boolean)
object SystemMsg:
  def mustRead(userId: UserId, text: String) = SystemMsg(userId, text, true)
  def standard(userId: UserId, text: String) = SystemMsg(userId, text, false)

case class PayoutMessages(
    userIds: List[UserId],
    tourName: String,
    tourUrl: Url,
    finishedAt: Instant = nowInstant
)

type ID = String

case class IdText(id: String, text: String)

trait MsgApi:
  def postPreset(destId: UserId, preset: MsgPreset): Fu[PostResult]
  def post(
      orig: UserId,
      dest: UserId,
      text: String,
      multi: Boolean = false,
      date: Instant = nowInstant,
      ignoreSecurity: Boolean = false,
      mustRead: Boolean = false,
      apiProxy: Option[lila.core.security.IsProxy] = None,
      hasDestBearer: Boolean = false
  ): Fu[PostResult]
  def systemPost(msg: SystemMsg): Fu[PostResult]
