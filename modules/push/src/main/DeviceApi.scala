package lila.push

import reactivemongo.api.bson.*
import scalalib.net.UserAgent

import lila.db.dsl.{ *, given }

final private class DeviceApi(coll: Coll)(using Executor):

  private given BSONDocumentHandler[Device] = Macros.handler

  lila.common.Bus.sub[lila.core.user.UserDelete]: del =>
    coll.delete.one(bdoc("userId" -> del.id)).void

  private[push] def findByDeviceId(deviceId: String): Fu[Option[Device]] =
    coll.find(bid(deviceId)).one[Device]

  private[push] def findLastManyByUserId(platform: String, max: Int)(userId: UserId): Fu[List[Device]] =
    coll
      .find(
        bdoc(
          "platform" -> platform,
          "userId" -> userId
        )
      )
      .sort(bdoc("seenAt" -> -1))
      .cursor[Device]()
      .list(max)

  private[push] def findLastOneByUserId(platform: String)(userId: UserId): Fu[Option[Device]] =
    findLastManyByUserId(platform, 1)(userId).dmap(_.headOption)

  def register(user: User, platform: String, deviceId: String)(using ua: UserAgent) =
    lila.mon.push.register.in(platform).increment()
    val device = Device(
      _id = deviceId,
      platform = platform,
      userId = user.id,
      seenAt = nowInstant,
      ua = ua
    )
    for
      _ <- coll.update.one(bid(deviceId), device, upsert = true)
      // The registration token of an app instance starts with its FID: once the app registers its
      // FID, forget the token, or the device would get every notification twice.
      _ <- device.isFirebaseInstallationId.so:
        coll.delete.one(bdoc("userId" -> user.id, "_id".regexStart(s"$deviceId:"))).void
    yield ()

  def unregister(user: User) =
    lila.mon.push.register.out.increment()
    coll.delete.one(bdoc("userId" -> user.id)).void

  def delete(device: Device) =
    coll.delete.one(bid(device._id)).void
