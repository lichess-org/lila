package lila.racer

import play.api.libs.json.*

import lila.common.Json.given
import lila.core.pref.Pref
import lila.storm.StormJson

final class RacerJson:

  import StormJson.given

  given OWrites[RacerPlayer] = OWrites: p =>
    p.user.so(Json.toJsObject) ++
      Json.obj("name" -> p.name, "score" -> p.score)

  // full race data
  def data(race: RacerRace, player: RacerPlayer, pref: Pref) =
    Json.obj(
      "data" -> {
        Json
          .obj(
            "race" -> Json
              .obj("id" -> race.id.value)
              .add("lobby", race.isLobby)
              .add("practice", race.practice),
            "player" -> player,
            "puzzles" -> race.puzzles
          )
          .add("owner", race.owner == player.id) ++
          state(race)
      },
      "pref" -> pref
    )

  // socket updates
  def state(race: RacerRace) = Json
    .obj("players" -> race.players)
    .add("startsIn", race.startsInMillis)

  def apiResults(race: RacerRace) = Json
    .obj(
      "id" -> race.id,
      "owner" -> race.ownerName,
      "players" -> race.players,
      "puzzles" -> race.puzzles
    )
    .add("practice", race.practice)
    .add("startsAt", race.startsAt)
    .add("finishesAt", race.finishesAt)
    .add("rematch", race.rematch)
