package lila.common

import lila.core.security.IsProxy

object constants:

  // https://blog.ip2location.com/knowledge-base/what-are-the-proxy-types-supported-in-ip2proxy/
  val defaultRateLimitStrategy: IsProxy => Float =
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

  val bannedYoutubeIds = List(
    "7UpltimWY_E",
    "J_bzfjZZnjU",
    "xRiQe_tq7h0",
    "8IlVvluRbwk",
    "P3o0hPjrxgo",
    "d8TSD4f89i8",
    "b-WYer6Mjh0",
    "0GfVOMBIuLo",
    "g-DKTxYFkRQ",
    "Z5eWjccV7D0",
    "i3BT785qTWw",
    "K_Bn2phvLro",
    "V11ZQyAhEAM",
    "i3BT785qTWw",
    "ogavmoKE04Y",
    "JPim0DiXNHk",
    "roMv8RjhAQU",
    "8JdXqxGwtJU"
  )
