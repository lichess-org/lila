package lila.security

import play.api.libs.json.Json
import scalalib.net.UserAgent

import lila.common.HTTPRequest
import lila.core.net.ApiVersion
import lila.core.socket.Sri

object Mobile:

  object Api:

    val currentVersion = ApiVersion.lichobile

    val lichobileStatusJson = Json.obj(
      "api" -> Json.obj(
        "current" -> currentVersion.value,
        "olds" -> Json.arr()
      ),
      "mustUpgrade" -> true
    )

    val acceptedVersions: Set[ApiVersion] = ApiVersion.from(Set(1, 2, 3, 4, 5, 6))

    private val LichobileVersionHeaderPattern = """application/vnd\.lichess\.v(\d++)\+json""".r

    def lichobileRequestVersion(using req: Req): Option[ApiVersion] =
      HTTPRequest
        .accepts(req)
        .flatMap:
          case LichobileVersionHeaderPattern(v) =>
            ApiVersion.from(v.toIntOption).filter(acceptedVersions.contains)
          case _ => none

  // Lichess Mobile/{version} as:{username|anon} sri:{sri} os:{Android|iOS}/{os-version} dev:{device info}
  // see modules/api/src/test/MobileTest.scala
  import lila.core.net.LichessMobileUa

  object LichessMobileUa:
    def is(ua: UserAgent): Boolean = ua.value.startsWith("Lichess Mobile/")
    private val Regex =
      """(?i)lichess mobile/(\S+)(?: \(\d*\))? as:(\S+) sri:(\S+) os:(Android|iOS)/(\S+) dev:(.*)""".r
    def parse(req: Req): Option[LichessMobileUa] = parse(HTTPRequest.userAgent(req))
    def parse(ua: UserAgent): Option[LichessMobileUa] = is(ua).so:
      ua.value match
        case Regex(version, user, sri, osName, osVersion, device) =>
          val userId = (user != "anon").option(UserStr(user).id)
          lila.core.net.LichessMobileUa(version, userId, Sri(sri), osName, osVersion, device).some
        case _ => none
    def sriFromUA(using req: Req): Option[Sri] = parse(req).map(_.sri)

  // LM/{version} {Android|iOS}/{os-version} {device info}
  // stored in security documents
  case class LichessMobileUaTrim(version: String, osName: String, osVersion: String, device: String)

  object LichessMobileUaTrim:
    def is(ua: UserAgent): Boolean = ua.value.startsWith("LM/")
    private val Regex = """LM/(\S+) (Android|iOS)/(\S+) (.*)""".r
    def parse(ua: UserAgent): Option[LichessMobileUaTrim] = is(ua).so:
      ua.value match
        case Regex(version, osName, osVersion, device) =>
          LichessMobileUaTrim(version, osName, osVersion, device).some
        case _ => none
    def write(m: LichessMobileUa) = s"""LM/${m.version} ${m.osName}/${m.osVersion} ${m.device.take(60)}"""
