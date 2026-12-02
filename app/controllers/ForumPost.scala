package controllers

import lila.app.{ *, given }
import lila.core.i18n.I18nKey as trans
import lila.core.id.{ ForumCategId, ForumTopicSlug }
import lila.core.msg.SystemMsg
import lila.msg.MsgPreset

final class ForumPost(env: Env) extends LilaController(env):

  import env.forum.{ topicApi, topicRepo, postApi, forms, access }

  def search(text: String, page: Int) = AuthBody: _ ?=>
    _ ?=>
      NotForKids:
        if text.trim.isEmpty
        then Redirect(routes.ForumCateg.index)
        else
          for
            ids <- env.forumSearch(text, page)
            posts <- ids.mapFutureList(env.forum.postApi.viewsFromIds)
            pager <- posts.mapFutureResults: post =>
              access
                .isGrantedRead(post.topic.categId)
                .map:
                  lila.forum.PostView.WithReadPerm(post, _)
            page <- renderPage(views.forum.post.search(text, pager))
          yield Ok(page)

  def create(categId: ForumCategId, slug: ForumTopicSlug, page: Int) = AuthBody { ctx ?=> me ?=>
    NoBot:
      Found(topicApi.show(categId, slug, page)): (categ, topic, posts) =>
        if access.restrictedDiagnostic(topic) then notFound
        else if topic.closed then BadRequest("This topic is closed")
        else if topic.isOld then BadRequest("This topic is archived")
        else
          for
            canModCateg <- access.isGrantedMod(categ.id)
            replyBlocked <- access.isReplyBlockedOnUBlog(topic, canModCateg)
            res <-
              if replyBlocked then BadRequest.snip(trans.ublog.youBlockedByBlogAuthor()).toFuccess
              else
                categ.team.so(env.team.api.isLeader).flatMap { inOwnTeam =>
                  bindForm(forms.post(inOwnTeam))(
                    err =>
                      access.CategGrantWrite(categId, tryingToPostAsMod = true):
                        for
                          unsub <- env.timeline.status(s"forum:${topic.id}")
                          canModCateg <- access.isGrantedMod(categ.id)
                          page <- renderPage:
                            views.forum.topic
                              .show(
                                categ,
                                topic,
                                posts,
                                Some(err -> anyCaptcha),
                                unsub,
                                canModCateg = canModCateg
                              )
                        yield BadRequest(page)
                    ,
                    data =>
                      access.CategGrantWrite(categId, tryingToPostAsMod = ~data.modIcon):
                        limit.forumPost.use(rateLimited):
                          for
                            post <- postApi.makePost(categ, topic, data)
                            url = routes.ForumPost.redirect(post.id).url
                            _ <- env.memo.picfitApi
                              .addRef(Markdown(post.text), lila.forum.picRef(post.id), url.some)
                            _ = discard(maybeAutomod(post))
                          yield Redirect(url)
                  )
                }
          yield res
  }

  def edit(postId: ForumPostId) = AuthBody { ctx ?=> me ?=>
    Found(postApi.getPost(postId)): post =>
      for
        teamId <- env.forum.postApi.teamIdOfPost(post)
        inOwnTeam <- teamId.so(env.team.api.isLeader)
        res <- bindForm(forms.postEdit(inOwnTeam, post.text))(
          _ => Redirect(routes.ForumPost.redirect(postId)).toFuccess,
          data =>
            limit.forumPost.use(rateLimited):
              for
                post <- postApi.editPost(postId, data.changes)
                url = routes.ForumPost.redirect(post.id).url
                _ <- env.memo.picfitApi.addRef(Markdown(post.text), lila.forum.picRef(post.id), url.some)
                _ = discard(maybeAutomod(post))
              yield Redirect(url)
        )
      yield res
  }

  def delete(id: ForumPostId) = AuthBody { ctx ?=> me ?=>
    Found(postApi.getPost(id).flatMapz(postApi.viewOf)): view =>
      val post = view.post
      if post.userId.exists(_.is(me)) && !post.erased then
        if view.topic.nbPosts == 1 then
          env.forum.delete.deleteTopic(view).inject(Redirect(routes.ForumCateg.show(view.categ.id)))
        else postApi.erasePost(post).inject(Redirect(routes.ForumPost.redirect(id)))
      else
        def doDelete = for
          _ <- env.forum.delete.deletePost(view)
          _ =
            for
              userId <- post.userId
              reasonOpt <- forms.deleteWithReason.bindFromRequest().value
              topic <- topicRepo.forUser(me.some).byId(post.topicId)
              reason <- reasonOpt.filter(MsgPreset.forumDeletion.presets.contains)
              preset =
                if isGranted(_.ModerateForum) then MsgPreset.forumDeletion.byModerator
                else if topic.exists(_.isUblogAuthor(me)) then
                  MsgPreset.forumDeletion.byBlogAuthor(me.username)
                else MsgPreset.forumDeletion.byTeamLeader(post.categId)
            do env.msg.api.systemPost(SystemMsg.standard(userId, preset(reason, view.logFormatted)))
        yield NoContent
        access.isGrantedMod(post.categId).flatMap { granted =>
          if granted | isGranted(_.ModerateForum) then doDelete
          else
            topicRepo
              .forUser(me.some)
              .byId(post.topicId)
              .flatMap: topic =>
                if topic.exists(_.isUblogAuthor(me)) then doDelete
                else Forbidden("You cannot moderate this forum")
        }
  }

  def relocate(id: ForumPostId) = SecureBody(_.ModerateForum) { ctx ?=> me ?=>
    Found(postApi.getPost(id).flatMapz(postApi.viewOf)): post =>
      forms.relocateTo
        .bindFromRequest()
        .value
        .so: to =>
          env.forum.topicApi
            .relocate(post.topic, to)
            .map: topic =>
              post.post.userId.foreach: op =>
                val newUrl = routes.ForumTopic.show(to, topic.slug, 1).url
                env.msg.api.systemPost:
                  SystemMsg.standard(op, MsgPreset.forumRelocation(topic.name, newUrl))
              Redirect(routes.ForumCateg.show(to)).flashSuccess
  }

  def react(categId: ForumCategId, id: ForumPostId, reaction: String, v: Boolean) = Auth { _ ?=> me ?=>
    access.CategGrantWrite(categId):
      FoundSnip(postApi.react(categId, id, reaction, v)): post =>
        lila.ui.Snippet(views.forum.post.reactions(post, canReact = true))
  }

  def redirect(id: ForumPostId) = Open:
    Found(postApi.urlData(id, ctx.me)):
      case lila.forum.PostUrlData(categ, topic, page, postId) =>
        val call = routes.ForumTopic.show(categ, topic, page)
        Redirect(s"$call#$postId").withCanonical(call)

  private def maybeAutomod(post: lila.forum.ForumPost)(using me: Me) = for
    teamId <- env.forum.postApi.teamIdOfPost(post)
    onlyIfFlaggedImages <- teamId.fold(fuccess(false)): teamId =>
      env.team.api.forumAccessOf(teamId).map(_ != lila.core.team.Access.Everyone)
    url = routes.ForumPost.redirect(post.id).url
    _ <- env.report.api.automodComms(post.text, url, onlyIfFlaggedImages)
  yield ()
