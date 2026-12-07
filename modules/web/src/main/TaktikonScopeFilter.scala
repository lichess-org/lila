package lila.web

import org.apache.pekko.stream.Materializer
import play.api.mvc.*

import scala.concurrent.Future

/** Keeps the public site focused on games, tournaments, and puzzles. */
final class TaktikonScopeFilter(using val mat: Materializer) extends Filter:

  import TaktikonScopeFilter.*

  def apply(next: RequestHeader => Future[Result])(req: RequestHeader): Future[Result] =
    if hidden(req.path) then Future.successful(Results.NotFound("Раздел недоступен."))
    else next(req)

private object TaktikonScopeFilter:

  private val hiddenSections = Set(
    "forum",
    "team",
    "class",
    "coach",
    "streamer",
    "broadcast",
    "video",
    "tv",
    "simul",
    "learn",
    "practice",
    "study",
    "streak",
    "storm",
    "racer",
    "analysis",
    "opening",
    "editor",
    "import",
    "search",
    "patron",
    "swag"
  )

  private val nonLanguagePrefixes = Set("api", "embed")

  private def hidden(path: String): Boolean =
    val segments = path.split('/').filter(_.nonEmpty).toList match
      case lang :: rest if isLanguage(lang) => rest
      case other                           => other

    segments match
      case section :: _ if hiddenSections.contains(section) => true
      case "training" :: "coordinate" :: _                  => true
      case _                                                 => false

  private def isLanguage(segment: String): Boolean =
    segment.length <= 3 && segment.forall(_.isLetter) && !nonLanguagePrefixes.contains(segment)
