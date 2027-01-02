
package lila.team

import reactivemongo.api.bson.*
import lila.db.dsl.{ *, given }

final class TeamInviteRepo(val coll: Coll)(using Executor):

  import BSONHandlers.given

  def find(team: TeamId, user: UserId): Fu[Option[TeamInvite]] =
    coll.one[TeamInvite](selectId(team, user))

  def exists(team: TeamId, user: UserId): Fu[Boolean] =
    coll.exists(selectId(team, user))

  def insert(invite: TeamInvite): Fu[Boolean] =
    coll.insert.one(invite).map(_ => true)

  def remove(team: TeamId, user: UserId): Fu[Boolean] =
    coll.delete.one(selectId(team, user)).map(_.n == 1)

  def findByUser(user: UserId): Fu[List[TeamInvite]] =
    coll.list[TeamInvite](bdoc("user" -> user))

  def findPendingByUser(user: UserId): Fu[List[TeamInvite]] =
    coll.list[TeamInvite](
      and(
        bdoc("user" -> user),
        bdoc("declined".neq(true))
      )
    )

  def findActiveByTeam(team: TeamId): Fu[List[TeamInvite]] =
    coll.list[TeamInvite](
      and(
        bdoc("team" -> team),
        bdoc("declined".neq(true))
      )
    )

  private def selectId(team: TeamId, user: UserId) =
    bid(TeamInvite.makeId(team, user))


