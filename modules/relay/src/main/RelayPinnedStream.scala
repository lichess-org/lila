package lila.relay

import io.mola.galimatias.URL

import scala.jdk.CollectionConverters.*

import lila.core.config.NetDomain

trait RelayStream:

  val name: String
  val url: URL

  import RelayStream.*

  def upstream: Option[Upstream] = upstreamOf(url)

  def urlPairs(round: RelayRound)(using NetDomain): Option[(String, String)] =
    upstream.ifFalse(round.isFinished).map(_.urls.toPair)

case class RelayPinnedStream(name: String, url: URL, text: Option[String]) extends RelayStream

case class RelayExtraStream(name: String, url: URL) extends RelayStream

object RelayStream:
  case class Urls(embed: NetDomain => String, redirect: String):
    def toPair(using domain: NetDomain) = (embed(domain), redirect)
  sealed trait Upstream:
    def urls: Urls
  case class Youtube(id: String) extends Upstream:
    def urls = Urls(
      _ => s"https://www.youtube-nocookie.com/embed/${id}?disablekb=1&modestbranding=1&autoplay=1",
      s"https://www.youtube.com/watch?v=${id}"
    )
  case class Twitch(id: String) extends Upstream:
    def urls = Urls(
      parent => s"https://player.twitch.tv/?channel=${id}&parent=${parent}&autoplay=true",
      s"https://www.twitch.tv/${id}"
    )

  def upstreamOf(url: URL): Option[Upstream] =
    parseYoutube(url).orElse(parseTwitch(url))

  private def parseYoutube(url: URL): Option[Youtube] =
    if List("www.youtube.com", "youtube.com", "youtu.be").contains(url.host.toString) then
      url.pathSegments.asScala.toList match
        case List("live", id) => Option(Youtube(id))
        case _ => Option(url.queryParameter("v")).map(Youtube.apply)
    else None

  // https://www.twitch.tv/tcec_chess_tv
  private def parseTwitch(url: URL): Option[Twitch] =
    url.host.toString
      .endsWith("twitch.tv")
      .so:
        url.pathSegments.asScala.toList match
          case List(id) => Twitch(id).some
          case _ => none
