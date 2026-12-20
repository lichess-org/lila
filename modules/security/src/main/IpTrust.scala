package lila.security

import lila.common.HTTPRequest
import lila.core.net.IpAddress
import lila.core.security.{ Ip2ProxyApi, IsProxy }
import lila.ui.Context

final class IpTrust(proxyApi: Ip2ProxyApi, geoApi: GeoIP, firewall: Firewall)(using
    Executor,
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

  final class rateLimit[C <: Context](
      credits: Int,
      duration: FiniteDuration,
      key: String,
      strategy: IpTrust.type => RateLimitStrategy = _.defaultRateLimitStrategy
  ):
    import lila.core.limit.*
    import lila.memo.RateLimit as RL
    private val limiter = RL[IpAddress](credits, duration, key)

    def ofReq: ReqLimiter[C] = default =>
      cost =>
        handle =>
          ctx ?=>
            proxyApi
              .ofReq(ctx.req)
              .flatMap: proxy =>
                knownProxy(using proxy)(default)(cost)(handle)

    def knownProxy(using proxy: IsProxy): ReqLimiter[C] = default =>
      cost =>
        handle =>
          ctx ?=>
            val ip = HTTPRequest.ipAddress(ctx.req)
            val ipCostFactor =
              if HTTPRequest.ipTier(ctx.req).yes then 1
              else strategy(IpTrust)(proxy)
            limiter[FuResult](ip, default, (cost * ipCostFactor).toInt, s"proxy:$proxy")(handle)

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
  val defaultRateLimitStrategy: RateLimitStrategy =
    case IsProxy.vpn => 3
    case IsProxy.privacy => 3
    case IsProxy.tor => 4
    case IsProxy.server => 1.5f
    case IsProxy.enterprise => 1.5f
    case IsProxy.public => 5
    case IsProxy.web => 3
    case IsProxy.search => 0.5f
    case IsProxy.residential => 3
    case IsProxy.http1 => 2
    case _ => 1

  def proxyMultiplier(times: Float): RateLimitStrategy =
    case IsProxy.empty => 1
    case IsProxy.search => 0.5f // search factor is < 1 so don't multiply it
    case proxy => defaultRateLimitStrategy(proxy) * times

  def antiScraping(dch: Float, others: Float): RateLimitStrategy =
    case IsProxy.server => dch
    case IsProxy.http1 => dch
    case IsProxy.search => 0.5f // search factor is < 1 so don't multiply it
    case proxy => defaultRateLimitStrategy(proxy) * others

  type ThrottleStrategy = IsProxy => Float

  val defaultThrottleStrategy: ThrottleStrategy =
    case IsProxy.server => 1
    case IsProxy.enterprise => 1
    case IsProxy.search => 1
    case p => defaultRateLimitStrategy(p)
