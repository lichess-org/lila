package lila.core
package security

import play.api.data.Mapping
import play.api.mvc.{ Session, RequestHeader }

import lila.core.email.EmailAddress
import lila.core.id.SessionId
import lila.core.net.IpAddress
import lila.core.user.{ Me, User }
import lila.core.userId.{ UserId, UserName }

case class GarbageCollect(userId: UserId)
case class CloseAccount(userId: UserId)

case class ReopenAccount(user: User)

case class DeletePublicChats(userId: UserId)

trait LilaCookie:
  import play.api.mvc.*
  def cookie(
      name: String,
      value: String,
      maxAge: Option[Int] = None,
      httpOnly: Option[Boolean] = None
  ): Cookie

object LilaCookie:
  val sessionIdKey = "sid"
  val noRemember = "noRemember"
  def sessionId(req: RequestHeader): Option[SessionId] = sessionId(req.session)
  def sessionId(session: Session): Option[SessionId] = SessionId.from(session.get(sessionIdKey))

trait SecurityApi:
  def shareAnIpOrFp(users: PairOf[UserId]): Fu[Boolean]
  def getUserIdsWithSameIpAndPrint(userId: UserId): Fu[Set[UserId]]

case class TurnstilePublicConfig(key: String, enabled: Boolean)

trait SignupFormFields:
  val emailField: Mapping[EmailAddress]
  val uniqueUsername: Mapping[UserName]

opaque type FingerHash = String
object FingerHash extends OpaqueString[FingerHash]

case class UserSignup(
    user: User,
    email: EmailAddress,
    req: RequestHeader,
    fingerPrint: Option[FingerHash],
    suspIp: Boolean
)

case class ClearPassword(value: String) extends AnyVal:
  override def toString = "ClearPassword(****)"

case class HashedPassword(bytes: Array[Byte]):
  def isBlank = bytes.isEmpty

trait Authenticator:
  def passEnc(p: ClearPassword): HashedPassword
  def setPassword(id: UserId, p: ClearPassword): Funit

opaque type FloodSource = String
object FloodSource extends OpaqueString[FloodSource]
trait FloodApi:
  def allowMessage(source: FloodSource, text: String): Boolean

trait SpamApi:
  def detect(text: String): Boolean
  def replace(text: String): String

trait PromotionApi:
  def test(author: User, text: String, prevText: Option[String]): Boolean
  def save(author: UserId, text: String): Unit

opaque type IsProxy = String
object IsProxy extends OpaqueString[IsProxy]:
  extension (a: IsProxy)
    def yes = a.value.nonEmpty
    def no = !yes
    def in(any: (IsProxy.type => IsProxy)*) = any.exists(f => f(IsProxy) == a)
    def isVpn: Boolean = in(_.vpn, _.privacy, _.enterprise)
    def isSafeish: Boolean = a == empty || isVpn
    def isFloodish: Boolean = in(_.public, _.web, _.tor, _.server)
    def isCrawler: Boolean = a == search
    def isHttp1: Boolean = a == http1
    def couldBeEnum = isFloodish || isCrawler || isHttp1
    def name = a.value.nonEmpty.option(a.value)
  def unapply(a: IsProxy): Option[String] = a.name
  // https://blog.ip2location.com/knowledge-base/what-are-the-proxy-types-supported-in-ip2proxy/
  val vpn = IsProxy("VPN") // paid VPNs (safe for users)
  val privacy = IsProxy("CPN") // consumer privacy network (akin vpn)
  val tor = IsProxy("TOR") // tor exit node
  val server = IsProxy("DCH") // servers
  val enterprise = IsProxy("EPN") // enterprise private network
  val public = IsProxy("PUB") // public proxies (unsafe for users)
  val web = IsProxy("WEB") // web proxies (garbage)
  val search = IsProxy("SES") // search engine crawlers
  val residential = IsProxy("RES") // residential proxies (suspect)
  val http1 = IsProxy("HT1") // not found in proxy lists, but uses http 1.x
  val empty = IsProxy("")

type ReqProxy = RequestHeader => Fu[IsProxy]

trait Ip2ProxyApi:
  def ofReq: ReqProxy
  def ofIp(ip: IpAddress): Fu[IsProxy]
  def keepProxies(ips: Seq[IpAddress]): Fu[Map[IpAddress, String]]

opaque type UserTrust = Boolean
object UserTrust extends YesNo[UserTrust]
trait UserTrustApi:
  def get(id: UserId): Fu[UserTrust]

def canUploadImages(allowNewAccounts: Boolean)(using me: Me) = !me.marks.troll && me.kid.no && {
  me.isVerified ||
  allowNewAccounts ||
  (me.createdSinceDays(7) && !me.marks.alt)
}
