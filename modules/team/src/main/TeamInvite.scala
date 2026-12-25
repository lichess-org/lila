
package lila.team

import reactivemongo.api.bson.Macros.Annotations.Key

case class TeamInvite(
    @Key("_id") id: TeamInvite.ID,
    team: TeamId,
    user: UserId,
    date: Instant,
    declined: Boolean
)

object TeamInvite:

  type ID = String

  def makeId(team: TeamId, user: UserId): ID =
    s"$user@$team"

  def make(team: TeamId, user: UserId): TeamInvite =
    TeamInvite(
      id = makeId(team, user),
      team = team,
      user = user,
      date = nowInstant,
      declined = false
    )


