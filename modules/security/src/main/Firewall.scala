package lila.security

import play.api.libs.ws.DefaultBodyReadables.*
import play.api.libs.ws.StandaloneWSClient

import lila.core.net.{ ipAddress, IpAddress }

final class Firewall(
    config: SecurityConfig,
    scheduler: Scheduler,
    ws: StandaloneWSClient
)(using mode: play.api.Mode)(using Executor):

  private var proxies: Set[IpAddress] = Set.empty

  if mode.isProd then
    scheduler.scheduleWithFixedDelay(47.seconds, 15.minutes): () =>
      blockProxyScrapeIps()

  def blocksIp(ip: IpAddress): Boolean = proxies.contains(ip)

  def blocks(req: Req): Boolean =
    val v = blocksIp(lila.common.HTTPRequest.ipAddress(req))
    if v then lila.mon.security.firewall.block.increment()
    v

  def accepts(req: Req): Boolean = !blocks(req)

  private def blockProxyScrapeIps() =
    fetchProxyScrapeIps().map:
      case Right(ips) =>
        logger.info(s"Firewall: blocking ${ips.size} IPs from proxyscrape")
        lila.mon.security.firewall.ip.update(ips.size)
        proxies = ips
      case Left(status) =>
        logger.warn:
          s"Firewall: failed to fetch proxies from url: ${config.proxyscrapeUrl}, status: ${status}"

  private def fetchProxyScrapeIps(): Fu[Either[Int, Set[IpAddress]]] =
    if config.proxyscrapeUrl.isEmpty then fuccess(Right(Set.empty))
    else
      ws.url(config.proxyscrapeUrl)
        .get()
        .map: res =>
          if res.status == 200 then
            Right:
              res
                .body[String]
                .linesIterator
                .map(_.takeWhile(':' != _))
                .flatMap(ipAddress.from)
                .toSet
                .take(5000)
          else Left(res.status)
