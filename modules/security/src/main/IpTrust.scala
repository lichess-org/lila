package lila.security

import lila.common.HTTPRequest
import lila.core.net.IpAddress
import lila.core.security.{ Ip2ProxyApi, IsProxy }

final class IpTrust(proxyApi: Ip2ProxyApi, geoApi: GeoIP, firewall: Firewall)(using
    lila.core.config.RateLimit
):
  import IpTrust.*

  private[security] def isSuspicious(ip: IpAddress): Fu[Boolean] =
    if firewall.blocksIp(ip) then fuTrue
    else if geoApi.isSuspicious(ip) then fuTrue
    else proxyApi.ofIp(ip).dmap(_.yes)

  def ipData(ip: IpAddress): Fu[IpData] =
    proxyApi.ofIp(ip).dmap(IpData(_, geoApi.orUnknown(ip)))

  def reqData(req: Req)(using p: IsProxy): IpData =
    IpData(p, geoApi.orUnknown(HTTPRequest.ipAddress(req)))

  def isPubOrTor(req: Req): Fu[Boolean] = proxyApi
    .ofReq(req)
    .dmap:
      case IsProxy.public | IsProxy.tor => true
      case _ => false

  def rateLimitCostFactor(
      req: Req,
      strategy: IpTrust.type => RateLimitStrategy = _.defaultRateLimitStrategy
  ): Fu[Float] =
    proxyApi.ofReq(req).dmap(strategy(IpTrust))

  def throttle(base: MaxPerSecond)(using req: Req)(using Executor): Fu[MaxPerSecond] =
    if HTTPRequest.ipTier(req).yes then fuccess(base)
    else
      proxyApi
        .ofReq(req)
        .map(defaultThrottleStrategy)
        .map: div =>
          base.map(mps => (mps / div).toInt)

object IpTrust:

  case class IpData(proxy: IsProxy, location: Location)

  type RateLimitStrategy = IsProxy => Float

  // https://blog.ip2location.com/knowledge-base/what-are-the-proxy-types-supported-in-ip2proxy/
  val defaultRateLimitStrategy: RateLimitStrategy = lila.common.constants.defaultRateLimitStrategy

  def proxyMultiplier(times: Float): RateLimitStrategy =
    case IsProxy.empty => 1
    case IsProxy.search => 0.5f // search factor is < 1 so don't multiply it
    case proxy => defaultRateLimitStrategy(proxy) * times

  val defaultThrottleStrategy: IsProxy => Float =
    case IsProxy.server => 1
    case IsProxy.enterprise => 1
    case IsProxy.search => 1
    case p => defaultRateLimitStrategy(p)
