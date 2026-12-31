package controllers

import play.api.libs.json.Json
import play.api.mvc.Result
import scalalib.net.Bearer

import lila.app.{ *, given }
import lila.challenge.{ Challenge as ChallengeModel, Direction }
import lila.core.id.ChallengeId
import lila.game.AnonCookie
import lila.memo.RateLimit.Limited
import lila.oauth.{ EndpointScopes, OAuthScope, OAuthServer }
import lila.setup.ApiConfig

final class Challenge(env: Env) extends LilaController(env):
  def api = env.challenge.api

  def all = Auth { ctx ?=> me ?=>
    XhrOrRedirectHome:
      api.allFor(me).map(env.challenge.jsonView.apply).map(Ok(_))
  }

  def apiList = ScopedBody(_.Challenge.Read, _.Web.Mobile) { ctx ?=> me ?=>
    for all <- api.allFor(me, 300)
    yield Ok(env.challenge.jsonView.all(all))
  }

  def show(id: ChallengeId, color: Option[Color]) = Open:
    api
      .byId(id)
      .flatMap:
        case Some(c) => showChallenge(c)
        case None =>
          // The game can outlive its challenge.
          val gameId = id.into(GameId)
          Found(env.game.gameRepo.exists(gameId)):
            Redirect(routes.Round.watcher(gameId, color | Color.white))

  def apiShow(id: ChallengeId) = AnonOrScoped(_.Challenge.Read, _.Web.Mobile) { ctx ?=>
    Found(api.byId(id)): c =>
      val direction: Option[Direction] =
        if isMine(c) then Direction.Out.some
        else if isForMe(c) then Direction.In.some
        else none
      direction.so: dir =>
        for
          fullId <- c.accepted.so(env.round.proxyRepo.game(c.gameId).map2(c.fullIdOf(_, dir)))
          socketVersion <- ctx.isMobileOauth.so(env.challenge.version(c.id).dmap(some))
          json = env.challenge.jsonView.apiAndMobile(c, socketVersion, dir.some, fullId)
        yield Ok(json)
  }

  protected[controllers] def showId(id: ChallengeId)(using Context): Fu[Result] =
    Found(api.byId(id))(showChallenge(_))

  protected[controllers] def showChallenge(
      c: ChallengeModel,
      error: Option[String] = None,
      justCreated: Boolean = false
  )(using ctx: Context): Fu[Result] = for
    version <- env.challenge.version(c.id)
    mine = justCreated || isMine(c)
    direction =
      if mine then Direction.Out.some
      else if isForMe(c) then Direction.In.some
      else none
    json = env.challenge.jsonView.websiteAndLichobile(c, version, direction)
    res <- negotiate(
      html =
        if mine then
          targetSuggestions.flatMap: targets =>
            val page = views.challenge.mine(c, json, targets, error, getColor())
            if error.isDefined then BadRequest.page(page) else Ok.page(page)
        else
          Ok.async:
            for
              challenger <- c.challengerUserId.so(env.user.api.byIdWithPerf(_, c.perfType))
              relation <- (ctx.userId, c.challengerUserId).tupled.so(env.relation.api.fetchRelation.tupled)
            yield views.challenge.theirs(c, json, challenger, getColor(), relation)
      ,
      json = Ok(json)
    ).flatMap(withChallengeAnonCookie(mine && c.challengerIsAnon, c, owner = true))
  yield env.security.lilaCookie.ensure(res)

  private def targetSuggestions(using me: Option[Me]) = me.so: me =>
    for
      challengers <- env.game.gameRepo.recentChallengersOf(me.userId, Max(10))
      blocked <- env.relation.api.filterBlocked(me.userId, challengers)
      filtered = challengers.filterNot(blocked)
      targets <- env.user.lightUserApi.asyncManyFallback(filtered)
    yield targets

  private def isMine(challenge: ChallengeModel)(using Context) =
    challenge.challenger match
      case lila.challenge.Challenge.Challenger.Anonymous(secret) =>
        anonSecretFromCookieOrMobileSri.exists(_ == secret)
      case lila.challenge.Challenge.Challenger.Registered(userId, _) => ctx.is(userId)
      case lila.challenge.Challenge.Challenger.Open => false

  private def isForMe(challenge: ChallengeModel)(using me: Option[Me]) =
    challenge.destUserId.forall(dest => me.exists(_.is(dest))) &&
      !challenge.challengerUserId.so(orig => me.exists(_.is(orig)))

  import cats.mtl.Handle.*
  def accept(id: ChallengeId, color: Option[Color]) = Open:
    Found(api.byId(id)): c =>
      isForMe(c).so:
        allow:
          api
            .accept(c, ctx.req.sessionId.map(_.value), color)
            .flatMap:
              case None =>
                negotiate(
                  Redirect(routes.Challenge.show(c.id, color)),
                  notFoundJson("The Challenge has already been accepted")
                )
              case Some(pov) =>
                negotiateApi(
                  html = Redirect(routes.Round.watcher(pov.gameId, color | Color.white)),
                  api = _ => env.api.roundApi.player(pov, scalalib.data.Preload.none, none).map(Ok(_))
                ).flatMap(withChallengeAnonCookie(ctx.isAnon, c, owner = false))
        .rescue: err =>
          negotiate(
            Redirect(routes.Round.watcher(c.gameId, color | Color.white)),
            notFoundJson(err)
          )

  private def eitherBotLimitResponse(l: lila.bot.EitherBotLimit) = fuccess:
    l match
      case l: Limited => JsonLimited(l)
      case l: lila.bot.OpponentLimit =>
        import lila.bot.BotLimit.given
        BadRequest(Json.toJson(l))

  def apiAccept(id: ChallengeId, color: Option[Color]) =
    AnonOrScoped(_.Challenge.Write, _.Bot.Play, _.Board.Play, _.Web.Mobile, _.Web.Takex3) { ctx ?=>
      def tryRematch = ctx.useMe:
        env.bot.player
          .rematchAccept(id.into(GameId))
          .flatMap:
            case l: lila.bot.EitherBotLimit => eitherBotLimitResponse(l)
            case res: Boolean => if res then jsonOkResult else notFoundJson()
      api
        .byId(id)
        .flatMap:
          _.filter(isForMe) match
            case None => tryRematch
            case Some(c) if c.accepted => tryRematch
            case Some(c) =>
              ctx
                .useMe(c.challengerUserId.so(env.bot.limit.acceptLimitError))
                .map(eitherBotLimitResponse)
                .getOrElse:
                  val sri = lila.security.Mobile.LichessMobileUa.sriFromUA
                  allow:
                    api.accept(c, sri.map(_.value), color).inject(jsonOkResult)
                  .rescue: err =>
                    fuccess(BadRequest(jsonError(err)))
    }

  private def withChallengeAnonCookie(cond: Boolean, c: ChallengeModel, owner: Boolean)(
      res: Result
  ): Fu[Result] =
    cond
      .so:
        env.game.gameRepo.game(c.id.into(GameId)).map2 { game =>
          env.security.lilaCookie.cookie(
            AnonCookie.name,
            game.player(if owner then c.finalColor else !c.finalColor).id.value,
            maxAge = AnonCookie.maxAge.some,
            httpOnly = false.some
          )
        }
      .map:
        _.foldLeft(res)(_.withCookies(_))

  def decline(id: ChallengeId) = AuthBody { ctx ?=> _ ?=>
    Found(api.byId(id)): c =>
      isForMe(c).so:
        api
          .decline(
            c,
            bindForm(env.challenge.forms.decline)(_ => ChallengeModel.DeclineReason.default, _.realReason)
          )
          .inject(NoContent)
  }
  def apiDecline(id: ChallengeId) =
    ScopedBody(_.Challenge.Write, _.Bot.Play, _.Board.Play, _.Web.Mobile, _.Web.Takex3): ctx ?=>
      me ?=>
        api
          .activeByIdFor(id, me)
          .flatMap:
            case None =>
              env.bot.player
                .rematchDecline(id.into(GameId))
                .flatMap:
                  if _ then jsonOkResult
                  else notFoundJson()
            case Some(c) =>
              bindForm(env.challenge.forms.decline)(
                jsonFormError,
                data => api.decline(c, data.realReason).inject(jsonOkResult)
              )

  def cancel(id: ChallengeId) =
    Open:
      Found(api.byId(id)): c =>
        if isMine(c)
        then api.cancel(c).inject(NoContent)
        else notFound

  def apiCancel(id: ChallengeId) =
    AnonOrScoped(_.Challenge.Write, _.Bot.Play, _.Board.Play, _.Web.Mobile, _.Web.Takex3): ctx ?=>
      (ctx.user orElse anonSecretFromCookieOrMobileSri)
        .so(api.activeByIdBy(id, _))
        .flatMap:
          case Some(c) => api.cancel(c).inject(jsonOkResult)
          case None =>
            ctx.me.soUse: me ?=>
              api
                .activeByIdFor(id, me)
                .flatMap:
                  case Some(c) => api.decline(c, ChallengeModel.DeclineReason.default).inject(jsonOkResult)
                  case None =>
                    import lila.core.round.{ Tell, RoundBus }
                    env.game.gameRepo
                      .game(id.into(GameId))
                      .dmap:
                        _.flatMap(Pov(_, me))
                      .flatMapz: p =>
                        env.round.proxyRepo.upgradeIfPresent(p).dmap(some)
                      .flatMap:
                        case Some(pov) if pov.game.abortableByUser =>
                          lila.common.Bus.pub(Tell(pov.gameId, RoundBus.Abort(pov.playerId)))
                          jsonOkResult
                        case Some(pov) if pov.game.playable =>
                          Bearer.from(get("opponentToken")) match
                            case Some(bearer) =>
                              val required = OAuthScope.select(_.Challenge.Write).into(EndpointScopes)
                              allow:
                                for
                                  access <- env.oAuth.server.auth(bearer -> none, required)
                                  _ <- raiseIf(!pov.opponent.isUser(access.me)):
                                    OAuthServer.AuthError("Not the opponent token")
                                yield
                                  lila.common.Bus.pub(Tell(pov.gameId, RoundBus.AbortForce))
                                  jsonOkResult
                              .rescue: err =>
                                BadRequest(jsonError(err.message))
                            case None if api.isOpenBy(id, me) =>
                              if pov.game.abortable then
                                lila.common.Bus.pub(Tell(pov.gameId, RoundBus.AbortForce))
                                jsonOkResult
                              else BadRequest(jsonError("The game can no longer be aborted"))
                            case None => BadRequest(jsonError("Missing opponentToken"))
                        case _ => notFoundJson()

  def apiStartClocks(id: GameId) = Anon:
    Found(env.round.proxyRepo.game(id)): game =>
      val accepted = OAuthScope.select(_.Challenge.Write).into(EndpointScopes)
      def startNow =
        env.round.roundApi.tell(game.id, lila.core.round.StartClock)
        jsonOkResult
      allow:
        for res <-
            if game.hasAi
            then
              getAs[Bearer]("token1")
                .map(_ -> none)
                .traverse(env.oAuth.server.auth(_, accepted))
                .map:
                  _.exists(a => game.hasUserId(a.scoped.user.id)).option(startNow)
            else
              (getAs[Bearer]("token1"), getAs[Bearer]("token2"))
                .mapN(env.oAuth.server.authBoth(accepted))
                .so:
                  _.map: (u1, u2) =>
                    game.hasUserIds(u1.id, u2.id).option(startNow)
        yield res | notFoundJson()
      .rescue: err =>
        handleScopedFail(accepted, err)

  def toFriend(id: ChallengeId) = AuthBody { ctx ?=> _ ?=>
    Found(api.byId(id)): c =>
      if isMine(c) then
        bindForm(env.setup.forms.toFriend)(
          _ => NoContent,
          username =>
            limit.challenge.use(rateLimited):
              def redir = Redirect(routes.Challenge.show(c.id))
              env.user.repo.byId(username).flatMap {
                case None => redir
                case Some(dest) if ctx.is(dest) => redir
                case Some(dest) =>
                  env.challenge.granter.isDenied(dest, c.perfType.key.some).flatMap {
                    case Some(denied) =>
                      showChallenge(c, lila.challenge.ChallengeDenied.translated(denied).some)
                    case None => api.setDestUser(c, dest).inject(redir)
                  }
              }
        )
      else notFound
  }

  def apiCreate(username: UserStr) =
    ScopedBody(_.Challenge.Write, _.Bot.Play, _.Board.Play, _.Web.Mobile, _.Web.Takex3) { ctx ?=> me ?=>
      bindForm(env.setup.forms.api.user)(
        doubleJsonFormError,
        config =>
          limit.challenge.use(rateLimited, cost = if me.isApiHog then 0 else 1):
            allow:
              for
                destUser <- env.user.repo.enabledById(username)
                destUser <- destUser.raiseIfNone(s"No such user: $username")
                _ <- raiseIf(me.is(destUser))("You cannot challenge yourself")
                _ <- raiseIf(destUser.isBot && !config.rules.isEmpty)("Rules not applicable for bots")
                isFriend <- env.relation.api.fetchFollows(destUser.id, me.userId)
                restricted = config.onlyIfOpponentFollowsMe && !isFriend
                _ <- raiseIf(restricted)(s"$username does not follow you")
                cost = if isFriend || me.isApiHog then 0 else if destUser.isBot then 1 else 5
                res <- limit.challengeUser(me, rateLimited, cost = cost):
                  env.bot.limit
                    .challengeLimitError(me.light, destUser.light)
                    .map(eitherBotLimitResponse)
                    .getOrElse:
                      for
                        challenge <- makeOauthChallenge(config, me, destUser)
                        denied <- env.challenge.granter.isDenied(destUser, config.perfKey.some)
                        _ <- raiseIfSome(denied.map(lila.challenge.ChallengeDenied.translated))(funit)
                        createNow <- env.challenge.api.delayedCreate(challenge)
                        createNow <- createNow.raiseIfNone("Challenge not created")
                        socket <- ctx.isMobileOauth.optionFu(env.challenge.version(challenge.id))
                        json = env.challenge.jsonView.apiAndMobile(
                          challenge,
                          socket,
                          lila.challenge.Direction.Out.some
                        )
                        res <-
                          if config.keepAliveStream then
                            val stream = env.challenge.keepAliveStream(challenge, json)(createNow)
                            jsOptToNdJson(ndJson.addKeepAlive(stream)).toFuccess
                          else createNow().inject(Ok(json))
                      yield res
              yield res
            .rescue: err =>
              BadRequest(jsonError(err))
      )
    }

  private def makeOauthChallenge(config: ApiConfig, orig: lila.user.User, dest: lila.user.User) =
    import ChallengeModel.*
    for
      (orig, dest) <- env.user.perfsRepo.withPerf(orig -> dest, config.perfType, _.sec)
      gameId <- env.game.idGenerator.game
    yield make(
      availableGameId = gameId,
      variant = config.variant,
      initialFen = config.position,
      timeControl = makeTimeControl(config.clock, config.days),
      rated = config.rated,
      color = config.color.name,
      challenger = ChallengeModel.toRegistered(orig),
      destUser = dest.some,
      rematchOf = none,
      rules = config.rules
    )

  def openCreate = AnonOrScopedBody(parse.anyContent)(_.Challenge.Write, _.Web.Mobile, _.Web.Takex3): ctx ?=>
    bindForm(
      env.setup.forms.api.open(isAdmin = isGrantedOpt(_.ApiChallengeAdmin) || ctx.userIs(_.isVerified))
    )(
      jsonFormError,
      config =>
        limit.challenge.use(rateLimited):
          env.challenge.api
            .createOpen(config)
            .map: challenge =>
              Ok:
                val url = s"${env.net.baseUrl}/game/${challenge.id}"
                env.challenge.jsonView.apiAndMobile(challenge, none, none) ++ Json.obj(
                  "urlWhite" -> s"$url?color=white",
                  "urlBlack" -> s"$url?color=black"
                )
    )

  def offerRematchForGame(gameId: GameId) = AuthOrScoped(_.Web.Mobile) { _ ?=> me ?=>
    NoBot:
      Found(env.game.gameRepo.game(gameId)): g =>
        g.opponentOf(me).flatMap(_.userId).so(env.user.repo.byId).orNotFound { opponent =>
          env.challenge.granter
            .isDenied(opponent, g.perfKey.some)
            .flatMap:
              case Some(d) => BadRequest(jsonError(lila.challenge.ChallengeDenied.translated(d)))
              case _ =>
                api
                  .offerRematchForGame(g, me)
                  .map:
                    if _ then jsonOkResult
                    else BadRequest(jsonError("Sorry, couldn't create the rematch."))
        }
  }

  private def anonSecretFromCookieOrMobileSri(using Req) =
    req.sessionId.map(_.value) orElse lila.security.Mobile.LichessMobileUa.sriFromUA.map(_.value)
