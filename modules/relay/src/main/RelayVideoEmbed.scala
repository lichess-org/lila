package lila.relay

import play.api.mvc.Result

import lila.common.HTTPRequest
import lila.core.security.LilaCookie

enum RelayVideoEmbed:
  case No
  case Auto
  case PinnedStream
  case ExtraStream(index: Int)
  case Stream(userId: UserId)
  override def toString = this match
    case No => "no"
    case _ => ""

final class RelayVideoEmbedStore(baker: LilaCookie):

  import RelayVideoEmbed.*
  private val cookieName = "relayVideo"

  def read(using req: Req): RelayVideoEmbed =
    def fromCookie = req.cookies.get(cookieName).map(_.value).filter(_.nonEmpty) match
      case Some("no") => No
      case Some("ps") => PinnedStream
      case _ => Auto
    HTTPRequest.queryStringGet("embed") match
      case Some("no") => No
      case Some("ps") => PinnedStream
      // `:` can't appear in a username, so this can't shadow a Lichess streamer
      case Some(s"xs:$index") => index.toIntOption.filter(_ >= 0).fold(Auto)(ExtraStream.apply)
      case Some(name) => UserStr.read(name).fold(Auto)(u => Stream(u.id))
      case _ => fromCookie

  def write(embed: RelayVideoEmbed) = baker.cookie(
    name = cookieName,
    value = embed.toString,
    maxAge = some(60 * 60 * 3), // 3h
    httpOnly = false.some
  )

  def withCookie(f: RelayVideoEmbed => Fu[Result])(using Req, Executor): Fu[Result] =
    val embed = read
    f(embed).map:
      _.withCookies(write(embed))
