package lila.push

import scalalib.net.UserAgent

import scala.math.Ordered.orderingToOrdered

import lila.common.HTTPRequest
import lila.core.net.LichessMobileVersion

import LichessMobileVersion.given

final private case class Device(
    _id: String, // Firebase registration token or Firebase installation ID (FID)
    platform: String, // cordova platform (android, ios, firebase)
    userId: UserId,
    seenAt: Instant,
    ua: UserAgent
):
  def isMobile = HTTPRequest.isLichessMobile(ua)
  def isLichobile = HTTPRequest.isLichobile(ua)

  def isMobileVersionCompatible(version: LichessMobileVersion): Boolean =
    HTTPRequest.lichessMobileVersion(ua).exists(_ >= version)

  // A FID is 22 url-safe base64 characters, starting with c, d, e or f. A registration token is
  // much longer, and contains the FID of the app instance followed by a colon.
  def isFirebaseInstallationId = Device.fidRegex.matches(_id)

  def deviceId = platform match
    case "ios" => _id.grouped(8).mkString("<", " ", ">")
    case _ => _id

private object Device:
  private val fidRegex = "[cdef][A-Za-z0-9_-]{21}".r
