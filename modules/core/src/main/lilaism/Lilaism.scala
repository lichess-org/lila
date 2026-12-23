package lila.core.lilaism

object Lilaism extends LilaLibraryExtensions:

  export chess.Color
  export lila.core.id.{
    GameId,
    ChatId,
    TeamId,
    Flair,
    StudyId,
    StudyChapterId,
    TourId,
    SimulId,
    SwissId,
    ForumPostId,
    UblogPostId,
    RoomId
  }
  export lila.core.userId.{ UserId, UserName, UserStr, MyId, UserIdOf }
  export lila.core.data.{ Markdown, Html, JsonStr, Url, Path }
  export lila.core.perf.{ PerfKey, Perf }
  export lila.core.email.EmailAddress
  export lila.core.user.{ User, Me }
  export lila.core.game.{ Game, Pov }
  export play.api.mvc.RequestHeader as Req

  def some[A](a: A): Option[A] = Some(a)

  trait StringValue extends Any:
    def value: String
    override def toString = value
  given cats.Show[StringValue] = cats.Show.show(_.value)

  given cats.Show[play.api.mvc.Call] = cats.Show.show(_.url)

  // move somewhere else when we have more Eqs
  given cats.Eq[play.api.i18n.Lang] = cats.Eq.fromUniversalEquals

  given (using ctx: lila.core.Context): play.api.mvc.RequestHeader = ctx.req
  given (using ctx: lila.core.Context): Option[Me] = ctx.me

  import play.api.Mode
  extension (mode: Mode)
    inline def isDev = mode == Mode.Dev
    inline def isProd = mode == Mode.Prod
    inline def notProd = mode != Mode.Prod
