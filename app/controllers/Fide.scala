package controllers

import play.api.libs.json.*
import play.api.mvc.*
import lila.common.Json.lightUserWrites
import scalalib.paginator.Paginator

import lila.app.{ *, given }
import lila.core.fide.FidePlayerOrder
import lila.fide.{ Federation, FidePlayer }

final class Fide(env: Env) extends LilaController(env):

  import env.fide.json.given
  private def playerUrl(player: FidePlayer) = routes.Fide.show(player.id, player.slug)

  given OWrites[Paginator[FidePlayer.WithFollow]] = scalalib.Json.paginatorWriteNoNbResults

  private val getLimit = limit.authOrIp("fide.player")(
    period = 3.minutes,
    credits = 40,
    anon = Left(20)
  )

  def index(page: Int, q: Option[String] = None) = OpenOrScoped(_.Web.Mobile):
    Reasonable(page):
      val order = get("order").flatMap(FidePlayerOrder.byKey.get) | FidePlayerOrder.default
      env.fide
        .search(q, page, order)
        .flatMap:
          case Left(p) =>
            negotiate(
              Redirect(playerUrl(p.player)),
              JsonOk(env.fide.paginator.single(p))
            )
          case Right(pager) =>
            negotiate(
              renderPage(views.fide.player.index(pager, q.so(_.trim), order)).map(Ok(_)),
              JsonOk(pager)
            )

  def show(id: chess.FideId, slug: String, page: Int) = OpenOrScoped(_.Web.Mobile):
    WithProxy:
      limit.enumeration.fidePlayer(1, rateLimited):
        getLimit(1, rateLimited):
          env.fide.playerApi
            .get(id)
            .flatMap:
              case None => negotiate(NotFound.page(views.fide.player.notFound(id)), notFound)
              case Some(player) =>
                negotiate(
                  html =
                    if player.slug != slug then Redirect(playerUrl(player))
                    else
                      for
                        user <- env.title.api.publicUserOf(player.id)
                        tours <- env.relay.playerTour.playerTours(player, page)
                        isFollowing <- ctx.userId.so(env.fide.repo.follower.isFollowing(_, id))
                        ratings <- env.fide.repo.rating.get(player.id)
                        rendered <- renderPage(
                          views.fide.player.show(player, user, tours, ratings, isFollowing)
                        )
                      yield Ok(rendered)
                  ,
                  json = for
                    user <- env.title.api.publicUserOf(player.id)
                    isFollowing <- ctx.userId.so(env.fide.repo.follower.isFollowing(_, id))
                    ratings <- env.fide.repo.rating.get(player.id)
                  yield JsonOk:
                    Json
                      .toJsObject(FidePlayer.WithFollow(player, isFollowing))
                      .add("user" -> user.map(_.light)) ++ Json.obj("ratings" -> ratings.toJson)
                )

  def follow(fideId: chess.FideId, follow: Boolean) = AuthOrScopedBody(_.Web.Mobile): _ ?=>
    me ?=>
      val f = if follow then env.fide.repo.follower.follow else env.fide.repo.follower.unfollow
      for _ <- f(me.userId, fideId) yield NoContent

  def apiShow(id: chess.FideId) = Anon:
    WithProxy:
      limit.enumeration.fidePlayer(1, rateLimited):
        getLimit(1, rateLimited):
          Found(env.fide.playerApi.withFollow(id))(JsonOk(_).publicCache(1.hour))

  def apiRatings(id: chess.FideId) = AnonOrScoped():
    def proceed = JsonOk(env.fide.playerApi.getRatings(id).map(_.toJson))
    if isGrantedOpt(_.ApiHog) then proceed
    else
      WithProxy:
        limit.enumeration.fidePlayer(1, rateLimited):
          getLimit(1, rateLimited):
            proceed

  def apiSearch(q: String) = Anon:
    env.fide.search(q.some, 1, FidePlayerOrder.default).map(_.fold(Seq(_), _.currentPageResults)).map(JsonOk)

  def federations(page: Int) = Open:
    for
      feds <- env.fide.paginator.federations(page)
      renderedPage <- renderPage(views.fide.federation.index(feds))
    yield Ok(renderedPage)

  def federation(slug: String, page: Int) = Open:
    Found(env.fide.federationApi.find(slug)): fed =>
      val fedSlug = Federation.nameToSlug(fed.name)
      if slug != fedSlug then Redirect(routes.Fide.federation(fedSlug))
      else
        for
          players <- env.fide.paginator.federationPlayers(fed, page)
          playersList = views.fide.playerUi.playerList(
            players,
            FidePlayerOrder.default,
            routes.Fide.federation(fed.slug, _),
            sortable = false
          )
          rendered <- renderPage(views.fide.federation.show(fed, playersList))
        yield Ok(rendered)

  def playerPhoto(id: chess.FideId) = SecureBody(lila.web.HashedMultiPart(parse))(_.FidePlayer) { ctx ?=> _ ?=>
    Found(env.fide.playerApi.get(id)): p =>
      ctx.body.body.file("photo") match
        case Some(photo) =>
          for
            pic <- env.fide.playerApi.uploadPhoto(p, photo)
            picUrl = FidePlayer.PlayerPhoto(env.memo.picfitUrl, pic.id, _.Small)
            _ <- env.irc.api.fidePhoto(playerUrl(p).url, picUrl)
          yield Redirect(routes.Coach.edit)
        case None => Redirect(playerUrl(p))
  }

  def playerUpdate(id: chess.FideId) = SecureBody(_.FidePlayer) { ctx ?=> _ ?=>
    Found(env.fide.playerApi.get(id)): p =>
      bindForm(FidePlayer.form.credit(p))(
        _ => funit,
        credit =>
          for
            _ <- env.fide.playerApi.setPhotoCredit(p, credit)
            _ <- env.irc.api.fidePhotoCredits(playerUrl(p).url, credit | "-")
          yield ()
      ).inject(Redirect(playerUrl(p)))
  }
