package lila.study

import alleycats.Zero
import cats.mtl.Handle.*
import chess.format.{ Fen, UciPath }
import chess.format.pgn.{ Comment as CommentStr, Glyph, Tags }
import monocle.syntax.all.*
import org.apache.pekko.stream.scaladsl.*

import lila.common.Bus
import lila.core.data.ErrorMsg
import lila.core.perm.Granter
import lila.core.socket.Sri
import lila.core.study as hub
import lila.core.timeline.{ Propagate, StudyLike }
import lila.study.Node.extensions.*
import lila.tree.{ Branches, Clock }
import lila.tree.Node.{ Comment, Gamebook, Shapes }

final class StudyApi(
    studyRepo: StudyRepo,
    chapterRepo: ChapterRepo,
    sequencer: StudySequencer,
    studyMaker: StudyMaker,
    chapterMaker: ChapterMaker,
    inviter: StudyInvite,
    explorerGameHandler: ExplorerGameApi,
    topicApi: StudyTopicApi,
    lightUserApi: lila.core.user.LightUserApi,
    chatApi: lila.core.chat.ChatApi,
    serverEvalRequester: serverEval.Requester,
    analyser: lila.tree.Analyser,
    preview: ChapterPreviewApi,
    flairApi: lila.core.user.FlairApi,
    userApi: lila.core.user.UserApi
)(using
    Executor,
    org.apache.pekko.stream.Materializer,
    lila.core.fide.GetPlayer,
    lila.core.fide.Federation.GetName
)(using
    scheduler: Scheduler
) extends lila.core.study.StudyApi:

  import sequencer.*

  export studyRepo.{ byId, byOrderedIds as byIds, publicIdNames }

  def publicByIds(ids: Seq[StudyId]) = byIds(ids).map(_.filter(_.isPublic))

  def byIdAndOwner(id: StudyId, owner: User) =
    byId(id).map:
      _.filter(_.isOwner(owner.id))

  def isOwner(id: StudyId, owner: User) = byIdAndOwner(id, owner).map(_.isDefined)

  def byIdAndOwnerOrAdmin(id: StudyId, owner: User) =
    byId(id).map:
      _.filter(_.isOwner(owner.id) || Granter.ofUser(_.StudyAdmin)(owner))

  def isOwnerOrAdmin(id: StudyId, owner: User) = byIdAndOwnerOrAdmin(id, owner).map(_.isDefined)

  def byIdWithChapter(id: StudyId): Fu[Option[Study.WithChapter]] =
    byId(id).flatMapz: study =>
      chapterRepo
        .byId(study.position.chapterId)
        .flatMap:
          case None =>
            chapterRepo
              .firstByStudy(study.id)
              .flatMap:
                case None => fixNoChapter(study)
                case Some(chapter) =>
                  val fixed = study.withChapter(chapter)
                  studyRepo.updateSomeFields(fixed).inject(Study.WithChapter(fixed, chapter).some)
          case Some(chapter) => fuccess(Study.WithChapter(study, chapter).some)

  def byIdWithChapter(id: StudyId, chapterId: StudyChapterId): Fu[Option[Study.WithChapter]] =
    studyRepo.byIdWithChapter(chapterRepo.coll)(id, chapterId)

  def byIdWithChapterOrFallback(id: StudyId, chapterId: StudyChapterId): Fu[Option[Study.WithChapter]] =
    byIdWithChapter(id, chapterId).orElse(byIdWithChapter(id))

  def byIdWithFirstChapter(id: StudyId): Fu[Option[Study.WithChapter]] =
    byIdWithChapterFinder(id, chapterRepo.firstByStudy(id))

  def byChapterId(chapterId: StudyChapterId): Fu[Option[Study.WithChapter]] =
    chapterRepo.byId(chapterId).flatMapz { chapter =>
      studyRepo.byId(chapter.studyId).mapz(Study.WithChapter(_, chapter).some)
    }

  private[study] def byIdWithLastChapter(id: StudyId): Fu[Option[Study.WithChapter]] =
    byIdWithChapterFinder(id, chapterRepo.lastByStudy(id))

  private def byIdWithChapterFinder(
      id: StudyId,
      chapterFinder: => Fu[Option[Chapter]]
  ): Fu[Option[Study.WithChapter]] =
    byId(id).flatMapz: study =>
      chapterFinder
        .mapz(Study.WithChapter(study, _).some)
        .orElse(byIdWithChapter(id))

  private def fixNoChapter(study: Study): Fu[Option[Study.WithChapter]] =
    sequenceStudy(study.id) { study =>
      chapterRepo
        .existsByStudy(study.id)
        .flatMap:
          if _ then funit
          else
            for
              chap <- chapterMaker
                .fromFenOrPgnOrBlank(
                  study,
                  ChapterMaker.Data(StudyChapterName("Chapter 1")),
                  order = 1,
                  userId = study.ownerId
                )
              _ <- chapterRepo.insert(chap)
            yield preview.invalidate(study.id)
    } >> byIdWithFirstChapter(study.id)

  def recentByOwnerWithChapterCount = studyRepo.recentByOwnerWithChapterCount(chapterRepo.coll)
  def recentByContributorWithChapterCount = studyRepo.recentByContributorWithChapterCount(chapterRepo.coll)

  export chapterRepo.studyIdOf

  def members(id: StudyId): Fu[Option[StudyMembers]] = studyRepo.membersById(id)

  def importGame(
      data: StudyMaker.ImportGame,
      withRatings: Boolean
  )(using me: Me): Fu[Option[Study.WithChapter]] = data.form.as match
    case StudyForm.importGame.As.NewStudy =>
      create(data, withRatings).addEffect:
        _.so: sc =>
          Bus.pub(hub.StartStudy(sc.study.id))
    case StudyForm.importGame.As.ChapterOf(studyId) =>
      byId(studyId)
        .flatMap:
          case Some(study) if study.canContribute(me.userId) =>
            allow:
              addSingleChapter(
                studyId = study.id,
                data = data.form.toChapterData,
                sticky = study.settings.sticky,
                withRatings
              )(Who(me.userId, Sri(""))) >> byIdWithLastChapter(studyId)
            .rescue: _ =>
              fuccess(none)
          case _ => fuccess(none)
        .orElse(importGame(data.copy(form = data.form.copy(asStr = none)), withRatings))

  def create(
      data: StudyMaker.ImportGame,
      withRatings: Boolean,
      transform: Study => Study = identity
  )(using me: Me): Fu[Option[Study.WithChapter]] = for
    pre <- studyMaker(data, withRatings)
    chapter <- linkGameAnalysis(pre.chapter)
    sc = pre.copy(study = transform(pre.study), chapter = chapter)
    _ <- chapterRepo.insert(sc.chapter)
    _ <- studyRepo.insert(sc.study)
  yield sc.some

  private def linkGameAnalysis(chapter: Chapter): Fu[Chapter] =
    chapter.setup.gameId.fold(fuccess(chapter)): gameId =>
      analyser
        .byId(lila.tree.Analysis.Id(gameId))
        .map:
          _.fold(chapter): analysis =>
            serverEval
              .replace(chapter, analysis.some)
              .copy(
                serverEval = Chapter
                  .ServerEval(path = chapter.root.mainlinePath, done = true, fromGameId = gameId.some)
                  .some
              )

  def create(data: StudyForm.FormData)(using Me): Fu[Study.WithChapter] =
    for
      sc = studyMaker(data).focus(_.study.flair).replace(data.flair.flatMap(flairApi.set))
      _ <- chapterRepo.insert(sc.chapter)
      _ <- studyRepo.insert(sc.study)
    yield sc

  def cloneWithChat(me: User, prev: Study, update: Study => Study = identity): Fu[Option[Study]] = for
    study <- justCloneNoChecks(me, prev, update)
    _ <- chatApi.system(study.id.into(ChatId), s"Cloned from lichess.org/study/${prev.id}", _.study)
  yield study.some

  def justCloneNoChecks(
      me: User,
      prev: Study,
      update: Study => Study = identity
  ): Fu[Study] =
    val study1 = update(prev.cloneFor(me))
    chapterRepo
      .orderedByStudySource(prev.id)
      .map(_.cloneFor(study1))
      .mapAsync(1): c =>
        chapterRepo.insert(c).inject(c)
      .runWith(Sink.reduce[Chapter]((prev, _) => prev))
      .flatMap: first =>
        val study = study1.rewindTo(first.id)
        studyRepo.insert(study).inject(study)

  export preview.dataList.apply as chapterPreviews

  def maybeResetAndGetChapter(study: Study, chapter: Chapter): Fu[(Study, Chapter)] =
    val defaultResult = (study, chapter)
    if study.isRelay || !study.isOld || study.position == chapter.initialPosition
    then fuccess(defaultResult)
    else
      preview
        .dataList(study.id)
        .flatMap:
          _.headOption match
            case Some(first) =>
              val newStudy = study.rewindTo(first.id)
              if newStudy == study then fuccess(defaultResult)
              else
                studyRepo
                  .updateSomeFields(newStudy)
                  .zip(chapterRepo.byId(first.id))
                  .map: (_, newChapter) =>
                    (newStudy, newChapter | chapter)
            case None =>
              logger.warn(s"Couldn't reset study ${study.id}, no first chapter id found?!")
              fuccess(defaultResult)

  def talk(userId: UserId, studyId: StudyId, text: String) =
    byId(studyId).foreach:
      _.filter(_.canChat(userId)).foreach: study =>
        chatApi.write(
          study.id.into(ChatId),
          userId = userId,
          text = text,
          publicSource = study.isPublic.option(lila.core.chat.PublicSource.Study(studyId)),
          busChan = _.study
        )

  def setPath(studyId: StudyId, position: Position.Ref)(who: Who): Funit =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        chapterRepo
          .byId(position.chapterId)
          .map:
            _.filter: c =>
              c.root.pathExists(position.path) && study.position.chapterId == c.id
          .flatMap:
            case None => fuccess(sendTo(study.id)(_.reloadSri(who.sri)))
            case Some(_) if study.position.path != position.path =>
              for _ <- studyRepo.setPosition(study.id, position)
              yield sendTo(study.id)(_.setPath(position, who))
            case _ => funit

  def addNode(args: AddNode): Funit =
    import args.{ *, given }
    sequenceStudyWithChapter(studyId, positionRef.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          doAddNode(args, study, Position(chapter, positionRef.path))
    .flatMapz(_())

  private def doAddNode(args: AddNode, study: Study, position: Position): Fu[Option[() => Funit]] =
    import args.{ *, given }
    position.chapter.root
      .nodeAt(position.path)
      .so: fromNode =>
        args
          .node(position.chapter.setup.variant, fromNode.fen)
          .map(_.withoutChildren)
          .fold(
            err => fufail(err.toString),
            node =>
              if node.ply >= Node.MAX_PLIES then fuccess(none)
              else if position.chapter.isOverweight then
                logger.info(s"Overweight chapter ${study.id}/${position.chapter.id}")
                reloadSriBecauseOf(study, who.sri, position.chapter.id, "overweight".some)
                fuccess(none)
              else
                position.chapter.addNode(node, position.path, relay) match
                  case None =>
                    reloadSriBecauseOf(study, who.sri, position.chapter.id)
                    fufail(s"Invalid addNode ${study.id} ${position.ref} $node")
                  case Some(chapter) =>
                    chapter.root.nodeAt(position.path).so { parent =>
                      parent.children.get(node.id).so { node =>
                        val newPosition = position.ref + node
                        for
                          _ <- chapterRepo.addSubTree(chapter, node, position.path, relay)
                          _ <-
                            if opts.sticky
                            then studyRepo.setPosition(study.id, newPosition)
                            else fuccess(setStudyUpdated(study))
                          _ = sendTo(study.id):
                            _.addNode(
                              position.ref,
                              node,
                              chapter.setup.variant,
                              sticky = opts.sticky,
                              relay,
                              who
                            )
                          isMainline = newPosition.path.isMainline(chapter.root)
                          promoteToMainline = opts.promoteToMainline && !isMainline
                        yield promoteToMainline.option: () =>
                          promote(study.id, position.ref + node, toMainline = true)
                      }
                    }
          )

  def deleteNodeAt(studyId: StudyId, position: Position.Ref)(who: Who) =
    sequenceStudyWithChapter(studyId, position.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          chapter.updateRoot(_.withChildren(_.deleteNodeAtAndPruneComp(position.path))) match
            case Some(newChapter) =>
              for _ <- chapterRepo.update(newChapter)
              yield
                sendTo(study.id)(_.deleteNode(position, who))
                setStudyUpdated(study)
            case None =>
              reloadSriBecauseOf(study, who.sri, chapter.id)
              fufail(s"Invalid delNode $studyId $position")

  def resetRoot(
      studyId: StudyId,
      chapterId: StudyChapterId,
      newRoot: lila.tree.Root,
      newVariant: chess.variant.Variant
  )(who: Who) =
    sequenceStudyWithChapter(studyId, chapterId):
      case Study.WithChapter(study, prevChapter) =>
        val chapter = prevChapter
          .copy(root = newRoot)
          .focus(_.setup.variant)
          .replace(newVariant)
        for
          _ <- chapterRepo.update(chapter)
          _ = reloadStudy(studyId, who)
        yield chapter.some

  def clearAnnotations(studyId: StudyId, chapterId: StudyChapterId)(who: Who) =
    sequenceStudyWithChapter(studyId, chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          val newChapter =
            chapter.copy(serverEval = none).updateRoot(_.clearAnnotationsRecursively.some) | chapter
          for
            _ <- chapterRepo.update(newChapter)
            _ = if chapter.serverEval.isDefined then
              Bus.pub(lila.core.fishnet.Bus.StudyChapterDelete(chapter.id :: Nil))
          yield reloadStudy(study.id, who)

  def clearVariations(studyId: StudyId, chapterId: StudyChapterId)(who: Who) =
    sequenceStudyWithChapter(studyId, chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          for _ <- chapterRepo.update(chapter.copy(root = chapter.root.clearVariations))
          yield reloadStudy(study.id, who)

  // rewrites the whole chapter because of `forceVariation`. Very inefficient.
  def promote(studyId: StudyId, position: Position.Ref, toMainline: Boolean)(using who: Who): Funit =
    sequenceStudyWithChapter(studyId, position.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          chapter
            .updateRoot:
              _.withChildren: children =>
                if toMainline then children.promoteToMainlineAt(position.path)
                else children.promoteUpAt(position.path)._1F
            .match
              case Some(newChapter) =>
                chapterRepo.update(newChapter) >>
                  newChapter.root.children
                    .nodesOn:
                      newChapter.root.mainlinePath.intersect(position.path)
                    .collect:
                      case (node, path) if node.forceVariation =>
                        doForceVariation(Study.WithChapter(study, newChapter), path, force = false, who)
                    .parallel
                    .map: _ =>
                      sendTo(study.id)(_.promote(position, toMainline, who))
                      setStudyUpdated(study)
              case None =>
                reloadSriBecauseOf(study, who.sri, chapter.id)
                fufail(s"Invalid promoteToMainline $studyId $position")

  def forceVariation(studyId: StudyId, position: Position.Ref, force: Boolean)(who: Who): Funit =
    sequenceStudyWithChapter(studyId, position.chapterId): sc =>
      Contribute(who.u, sc.study):
        doForceVariation(sc, position.path, force, who)

  private def doForceVariation(sc: Study.WithChapter, path: UciPath, force: Boolean, who: Who): Funit =
    sc.chapter.forceVariation(force, path) match
      case Some(newChapter) =>
        for _ <- chapterRepo.forceVariation(force)(newChapter, path)
        yield sendTo(sc.study.id)(_.forceVariation(Position(newChapter, path).ref, force, who))
      case None =>
        reloadSriBecauseOf(sc.study, who.sri, sc.chapter.id)
        fufail(s"Invalid forceVariation ${Position(sc.chapter, path)} $force")

  def setRole(studyId: StudyId, userId: UserId, roleStr: String)(who: Who) =
    sequenceStudy(studyId): study =>
      canActAsOwner(study, who.u).flatMapz:
        val role = StudyMember.Role.byId.getOrElse(roleStr, StudyMember.Role.Read)
        val members = study.members.update(userId, _.copy(role = role))
        for _ <- studyRepo.setRole(study, userId, role) yield onMembersChange(study, members, members.ids)

  def invite(
      byUserId: UserId,
      studyId: StudyId,
      username: UserStr,
      isPresent: UserId => Fu[Boolean]
  ) =
    sequenceStudy(studyId): study =>
      inviter(byUserId, study, username, isPresent).map: user =>
        val members = study.members + StudyMember.make(user)
        onMembersChange(study, members, members.ids)

  def kick(studyId: StudyId, userId: UserId, who: MyId) =
    sequenceStudy(studyId): study =>
      studyRepo
        .isAdminMember(study, who)
        .flatMap: isAdmin =>
          val allowed = study.isMember(userId) && {
            (isAdmin && !study.isOwner(userId)) || (study.isOwner(who) ^ (who.is(userId)))
          }
          allowed.so:
            for _ <- studyRepo.removeMember(study.id, userId)
            yield onMembersChange(study, (study.members - userId), study.members.ids)

  export studyRepo.{ isMember, isContributor }

  private def reloadStudy(id: StudyId, who: Who) =
    sendTo(id)(_.reloadStudy(who))
    setStudyUpdated(id)

  private def onMembersChange(
      study: Study,
      members: StudyMembers,
      sendToUserIds: Iterable[UserId]
  ): Unit =
    sendTo(study.id)(_.reloadMembers(members, sendToUserIds))
    setStudyUpdated(study)
    Bus.pub(StudyMembers.OnChange(study))

  def setShapes(studyId: StudyId, position: Position.Ref, shapes: Shapes)(who: Who) =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        chapterRepo
          .byIdAndStudy(position.chapterId, study.id)
          .flatMapz: chapter =>
            chapter.setShapes(shapes, position.path) match
              case Some(newChapter) =>
                setStudyUpdated(study)
                for _ <- chapterRepo.setShapes(shapes)(newChapter, position.path)
                yield sendTo(study.id)(_.setShapes(position, shapes, who))
              case None =>
                reloadSriBecauseOf(study, who.sri, chapter.id)
                fufail(s"Invalid setShapes $position $shapes")

  def setClock(studyId: StudyId, position: Position.Ref, clock: Clock)(who: Who): Funit =
    sequenceStudyWithChapter(studyId, position.chapterId):
      doSetClock(_, position, clock)(who)

  private def doSetClock(sc: Study.WithChapter, position: Position.Ref, clock: Clock)(
      who: Who
  ): Funit =
    sc.chapter.setClock(clock.some, position.path) match
      case Some(chapter, newCurrentClocks) =>
        setStudyUpdated(sc.study)
        for _ <- chapterRepo.setClockAndDenorm(chapter, position.path, clock, newCurrentClocks)
        yield sendTo(sc.study.id)(_.setClock(position, clock.centis.some, newCurrentClocks))
      case None =>
        reloadSriBecauseOf(sc.study, who.sri, position.chapterId)
        fufail(s"Invalid setClock $position $clock")

  def setTagFromUI(studyId: StudyId, setTag: SetTag)(who: Who) =
    setTag.validate.so: tag =>
      sequenceStudyWithChapter(studyId, setTag.chapterId):
        case Study.WithChapter(study, chapter) =>
          Contribute(who.u, study):
            for
              filledTags <- StudyPgnTags.fillPlayer(chapter.tags, tag)
              newTags = (filledTags | chapter.tags) + tag
              _ <- doSetTags(study, chapter, StudyPgnTags(newTags), who)
            yield if study.isRelay then Bus.pub(AfterSetTagOnRelayChapter(setTag.chapterId, tag))

  def setTagsAndRename(
      studyId: StudyId,
      chapterId: StudyChapterId,
      tags: Tags,
      newName: Option[StudyChapterName]
  )(who: Who) =
    sequenceStudyWithChapter(studyId, chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          for
            _ <- newName.so(chapterRepo.setName(chapterId, _))
            _ <- doSetTags(study, chapter, tags, who)
          yield setStudyUpdated(study)

  private def doSetTags(study: Study, oldChapter: Chapter, tags: Tags, who: Who): Funit =
    (tags != oldChapter.tags).so:
      val chapter = oldChapter.copy(tags = tags)
      for
        _ <- chapterRepo.setTagsFor(chapter)
        _ <- StudyPgnTags
          .setRootClockFromTags(chapter)
          .so: c =>
            c.root.clock.so: clock =>
              doSetClock(Study.WithChapter(study, c), Position(c, UciPath.root).ref, clock)(who)
      yield
        sendTo(study.id)(_.setTags(chapter.id, chapter.tags, who))
        setStudyUpdated(study)

  def setComment(studyId: StudyId, position: Position.Ref, text: CommentStr)(who: Who) =
    sequenceStudyWithChapter(studyId, position.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          lightUserApi
            .async(who.u)
            .flatMapz: author =>
              val comment = Comment(Comment.Id.make, text, Comment.author(author))
              doSetComment(study, Position(chapter, position.path), comment, who)

  private def doSetComment(study: Study, position: Position, comment: Comment, who: Who): Funit =
    position.chapter.setComment(comment, position.path) match
      case Some(newChapter) =>
        newChapter.root.nodeAt(position.path).so { node =>
          node.comments.findBy(comment.by).so { c =>
            for _ <- chapterRepo.setComments(node.comments.filterEmpty)(newChapter, position.path)
            yield
              sendTo(study.id)(_.setComment(position.ref, c, who))
              setStudyUpdated(study)
          }
        }
      case None =>
        reloadSriBecauseOf(study, who.sri, position.chapter.id)
        fufail(s"Invalid setComment ${study.id} $position")

  def deleteComment(studyId: StudyId, position: Position.Ref, id: Comment.Id)(who: Who) =
    sequenceStudyWithChapter(studyId, position.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          chapter.deleteComment(id, position.path) match
            case Some(newChapter) =>
              for _ <- chapterRepo.update(newChapter)
              yield
                sendTo(study.id)(_.deleteComment(position, id, who))
                setStudyUpdated(study)
            case None =>
              reloadSriBecauseOf(study, who.sri, chapter.id)
              fufail(s"Invalid deleteComment $studyId $position $id")

  def toggleGlyph(studyId: StudyId, position: Position.Ref, glyph: Glyph)(who: Who) =
    sequenceStudyWithChapter(studyId, position.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          chapter.toggleGlyph(glyph, position.path) match
            case Some(newChapter) =>
              setStudyUpdated(study)
              newChapter.root.nodeAt(position.path).so { node =>
                for _ <- chapterRepo.setGlyphs(node.glyphs)(newChapter, position.path)
                yield newChapter.root.nodeAt(position.path).foreach { node =>
                  sendTo(study.id)(_.setGlyphs(position, node.glyphs, who))
                }
              }
            case None =>
              reloadSriBecauseOf(study, who.sri, chapter.id)
              fufail(s"Invalid toggleGlyph $studyId $position $glyph")

  def setGamebook(studyId: StudyId, position: Position.Ref, gamebook: Gamebook)(who: Who) =
    sequenceStudyWithChapter(studyId, position.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          chapter.setGamebook(gamebook, position.path) match
            case Some(newChapter) =>
              setStudyUpdated(study)
              chapterRepo.setGamebook(gamebook)(newChapter, position.path)
            case None =>
              reloadSriBecauseOf(study, who.sri, chapter.id)
              fufail(s"Invalid setGamebook $studyId $position")

  def explorerGame(studyId: StudyId, data: ExplorerGame)(who: Who) =
    sequenceStudyWithChapter(studyId, data.position.chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(who.u, study):
          if data.insert then
            explorerGameHandler
              .insert(study, Position(chapter, data.position.path), data.ref, who.u)
              .flatMap:
                case None =>
                  reloadSriBecauseOf(study, who.sri, chapter.id)
                  fufail(s"Invalid explorerGame insert $studyId $data")
                case Some(chapter, path) =>
                  setStudyUpdated(study)
                  chapter.root.nodeAt(path).so { parent =>
                    for _ <- chapterRepo.setChildren(parent.children)(chapter, path)
                    yield sendTo(study.id)(_.reloadAll)
                  }
          else
            explorerGameHandler
              .quote(data.ref, who.u)
              .flatMapz:
                doSetComment(study, Position(chapter, data.position.path), _, who)

  def addChapter(studyId: StudyId, data: ChapterMaker.Data, sticky: Boolean, withRatings: Boolean)(
      who: Who
  ): FuRaise[ErrorMsg, List[Chapter]] =
    data.manyGames match
      case Some(datas) =>
        datas.sequentially(addSingleChapter(studyId, _, sticky, withRatings)(who)).map(_.flatten)
      case _ =>
        addSingleChapter(studyId, data, sticky, withRatings)(who).dmap(_.toList)

  def addSingleChapter(studyId: StudyId, data: ChapterMaker.Data, sticky: Boolean, withRatings: Boolean)(
      who: Who
  ): FuRaise[ErrorMsg, Option[Chapter]] =
    sequenceStudy(studyId): study =>
      for
        _ <- raiseIf(!study.canContribute(who.u))(ErrorMsg("No permission to add chapter"))
        count <- chapterRepo.countByStudyId(study.id)
        _ <- raiseIf(Study.maxChapters <= count)(ErrorMsg("Too many chapters"))
        _ <- data.initial.so:
          chapterRepo
            .firstByStudy(study.id)
            .flatMap:
              _.filter(_.isEmptyInitial).so(chapterRepo.delete)
        order <- chapterRepo.nextOrderByStudy(study.id)
        chapter <- chapterMaker(study, data, order, who.u, withRatings, nameOrder = (count + 1).some)
          .recoverWith:
            case StudyValidationException(error) =>
              sendTo(study.id)(_.validationError(error, who.sri))
              ErrorMsg(error).raise
        maybeWithAnalysis <- linkGameAnalysis(chapter)
        _ <- doAddChapter(study, maybeWithAnalysis, sticky, who)
      yield maybeWithAnalysis.some

  def rename(studyId: StudyId, name: StudyName): Funit =
    sequenceStudy(studyId): old =>
      val study = old.copy(name = name)
      studyRepo.updateSomeFields(study)

  def importPgns(studyId: StudyId, datas: List[ChapterMaker.Data], sticky: Boolean, withRatings: Boolean)(
      who: Who
  ): Future[(List[Chapter], Option[ErrorMsg])] =
    datas
      .sequentiallyRaise:
        addSingleChapter(studyId, _, sticky, withRatings)(who)
      .dmap: (oc, errors) =>
        (oc.flatten, errors)

  def doAddChapter(study: Study, chapter: Chapter, sticky: Boolean, who: Who): Funit =
    for
      _ <- chapterRepo.insert(chapter)
      newStudy = study.withChapter(chapter)
      _ <- if sticky then studyRepo.updateSomeFields(newStudy) else fuccess(setStudyUpdated(study))
      _ = preview.invalidate(study.id)
    yield sendTo(study.id)(_.addChapter(newStudy.position, sticky, who))

  def setChapter(studyId: StudyId, chapterId: StudyChapterId)(who: Who) =
    sequenceStudy(studyId): study =>
      study.canContribute(who.u).so(doSetChapter(study, chapterId, who))

  private def doSetChapter(study: Study, chapterId: StudyChapterId, who: Who) =
    (study.position.chapterId != chapterId).so:
      chapterRepo.byIdAndStudy(chapterId, study.id).flatMapz { chapter =>
        val newStudy = study.withChapter(chapter)
        for _ <- studyRepo.updateSomeFields(newStudy)
        yield sendTo(study.id)(_.changeChapter(newStudy.position, who))
      }

  def editChapter(studyId: StudyId, data: ChapterMaker.EditData)(who: Who) =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        chapterRepo.byIdAndStudy(data.id, studyId).flatMapz { chapter =>
          val newChapter = chapter.copy(
            name = Chapter.fixName(data.name),
            practice = data.isPractice.option(true),
            gamebook = data.isGamebook.option(true),
            conceal = (chapter.conceal, data.isConceal) match
              case (None, true) => chapter.root.ply.some
              case (Some(_), false) => None
              case _ => chapter.conceal
            ,
            setup = chapter.setup.copy(
              orientation = data.orientation match
                case ChapterMaker.Orientation.Fixed(color) => color
                case _ => chapter.setup.orientation
            ),
            description = data.hasDescription.option {
              chapter.description | "-"
            }
          )
          (chapter != newChapter).so:
            for
              _ <- chapterRepo.update(newChapter)
              concealChanged = chapter.conceal != newChapter.conceal
              shouldResetPosition =
                concealChanged && newChapter.conceal.isDefined && study.position.chapterId == chapter.id
              shouldReload =
                concealChanged ||
                  newChapter.setup.orientation != chapter.setup.orientation ||
                  newChapter.practice != chapter.practice ||
                  newChapter.gamebook != chapter.gamebook ||
                  newChapter.description != chapter.description
              shouldUpdateChapterPreviews = newChapter.name != chapter.name
              _ <- shouldResetPosition.so:
                studyRepo.setPosition(study.id, study.position.withPath(UciPath.root))
            yield
              if shouldReload then sendTo(study.id)(_.reloadStudy(who))
              if shouldUpdateChapterPreviews then invalidateAndSendChapterPreviews(study)
              setStudyUpdated(study)
        }

  def descChapter(studyId: StudyId, data: ChapterMaker.DescData)(who: Who) =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        chapterRepo.byIdAndStudy(data.id, studyId).flatMapz { chapter =>
          val newChapter = chapter.copy(
            description = data.clean.nonEmpty.option(data.clean)
          )
          (chapter != newChapter).so:
            for _ <- chapterRepo.update(newChapter)
            yield sendTo(study.id)(_.descChapter(newChapter.id, newChapter.description, who))
        }

  def deleteChapter(studyId: StudyId, chapterId: StudyChapterId)(who: Who) =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        chapterRepo.byIdAndStudy(chapterId, studyId).flatMapz { chapter =>
          for
            chaps <- chapterRepo.idNames(studyId)
            // deleting the only chapter? Automatically create an empty one
            _ <-
              if chaps.sizeIs < 2 then
                chapterMaker(
                  study,
                  ChapterMaker.Data(StudyChapterName("Chapter 1")),
                  1,
                  who.u,
                  withRatings = true
                ).flatMap: c =>
                  doAddChapter(study, c, sticky = true, who) >> doSetChapter(study, c.id, who)
              // deleting the current chapter? Automatically move to another one
              else
                (study.position.chapterId == chapterId).so:
                  val ids = chaps.map(_.id)
                  val i = ids.indexOf(chapterId)
                  val newIdOpt = LazyList(i + 1, i - 1, 0).flatMap(ids.lift).headOption
                  newIdOpt.so: newId =>
                    doSetChapter(study, newId, who)
            _ <- chapterRepo.delete(chapter.id)
          yield
            if chapter.serverEval.isDefined
            then Bus.pub(lila.core.fishnet.Bus.StudyChapterOrphan(chapterId :: Nil))
            invalidateAndSendChapterPreviews(study)
            setStudyUpdated(study)
        }

  def replaceChapterPgnMoves(
      studyId: StudyId,
      chapterId: StudyChapterId,
      pgn: chess.format.pgn.PgnStr
  )(using me: Me): Fu[Boolean] =
    byIdWithChapter(studyId, chapterId).flatMapz:
      case Study.WithChapter(study, chapter) =>
        study.isRelay.not.so:
          Contribute(me, study):
            for
              parsed <- chapterMaker.toStudyPgn(study, pgn, me.userId, strict = true)
              newChapter = chapter.copy(
                root = parsed.root,
                setup = chapter.setup.copy(variant = parsed.variant),
                conceal = chapter.conceal.map(_ => parsed.root.ply),
                serverEval = None
              )
              _ <- chapterRepo.update(newChapter)
              _ <- (study.position.chapterId == chapter.id).so:
                studyRepo.setPosition(study.id, study.position.withPath(UciPath.root))
            yield
              invalidateAndSendChapterPreviews(study)
              reloadStudy(study.id, Who(me.userId, Sri("api")))
              true

  def pasteChapterPgnContinuation(
      studyId: StudyId,
      chapterId: StudyChapterId,
      path: UciPath,
      pgn: chess.format.pgn.PgnStr
  )(using me: Me): Fu[Boolean] =
    byIdWithChapter(studyId, chapterId).flatMapz:
      case Study.WithChapter(study, chapter) =>
        study.isRelay.not.so:
          Contribute(me, study):
            for
              parsed <- chapterMaker.toStudyPgn(study, pgn, me.userId, strict = false)
              _ <-
                if parsed.variant != chapter.setup.variant then
                  fufail(
                    StudyValidationException(
                      s"Pasted PGN variant (${parsed.variant.key}) does not match this chapter (${chapter.setup.variant.key})."
                    )
                  )
                else if List(parsed.root, chapter.root).exists(unreasonableBranching)
                then
                  fufail(
                    StudyValidationException(
                      s"Chapter or pasted PGN has over 10 branches at some position."
                    )
                  )
                else fuccess(())
              targetNode <- chapter.root
                .nodeAt(path)
                .fold[Fu[lila.tree.Node]](
                  fufail(StudyValidationException("Invalid study path."))
                )(fuccess)
              continuation <-
                findContinuationInRoot(parsed.root, targetNode.fen, strict = true)
                  .orElse(findContinuationInRoot(parsed.root, targetNode.fen, strict = false))
                  .fold[Fu[Branches]](
                    fufail(StudyValidationException("No matching position was found in the pasted PGN."))
                  )(fuccess)
              _ <-
                if continuation.nonEmpty then fuccess(())
                else
                  fufail(
                    StudyValidationException(
                      "The pasted PGN matches the current position, but has no moves after it."
                    )
                  )
              newChapter <- mergeChapterPgnContinuation(chapter, path, continuation).fold[Fu[Chapter]](
                fufail(StudyValidationException("Invalid study path."))
              )(fuccess)
              _ <-
                if newChapter.isOverweight then
                  fufail(StudyValidationException("PGN has too many moves/nodes"))
                else chapterRepo.update(newChapter)
            yield
              invalidateAndSendChapterPreviews(study)
              reloadStudy(study.id, Who(me.userId, Sri("api")))
              true

  // update provided tags, keep missing tags, delete tags with empty value
  def updateChapterTagsFromApi(studyId: StudyId, chapterId: StudyChapterId, tags: Tags)(using me: Me) =
    sequenceStudyWithChapter(studyId, chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(me, study):
          val newTags = tags.value.foldLeft(chapter.tags): (ctags, tag) =>
            if tag.value.isEmpty
            then ctags - tag.name
            else ctags + tag
          doSetTags(study, chapter, newTags, Who(me.userId, Sri("")))

  def sortChapters(studyId: StudyId, chapterIds: List[StudyChapterId])(who: Who): Funit =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        for _ <- chapterRepo.updateOrders(study, chapterIds)
        yield
          invalidateAndSendChapterPreviews(study)
          setStudyUpdated(study)

  def descStudy(studyId: StudyId, desc: String)(who: Who) =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        val newStudy = study.copy(description = desc.nonEmpty.option(desc))
        (study != newStudy).so:
          for _ <- studyRepo.updateSomeFields(newStudy)
          yield sendTo(study.id)(_.descStudy(newStudy.description, who))

  def setTopics(studyId: StudyId, topicStrs: List[String])(who: Who) =
    sequenceStudy(studyId): study =>
      Contribute(who.u, study):
        val topics = StudyTopics.fromStrs(topicStrs, StudyTopics.studyMax)
        val newStudy = study.copy(topics = topics.some)
        val newTopics = study.topics.fold(topics)(topics.diff)
        (study != newStudy).so:
          for
            _ <- studyRepo.updateTopics(newStudy)
            _ <- topicApi.userTopicsAdd(who.u, newTopics)
          yield
            sendTo(study.id)(_.setTopics(topics, who))
            topicApi.recompute()

  def setVisibility(studyId: StudyId, visibility: hub.Visibility): Funit =
    sequenceStudy(studyId): study =>
      (study.visibility != visibility).so:
        for _ <- studyRepo.updateSomeFields(study.copy(visibility = visibility))
        yield sendTo(study.id)(_.reloadAll)

  def addTopics(studyId: StudyId, topics: List[String]) =
    sequenceStudy(studyId): study =>
      studyRepo.updateTopics(study.addTopics(StudyTopics.fromStrs(topics, StudyTopics.studyMax)))

  def editStudy(studyId: StudyId, data: StudyForm.FormData)(who: Who) =
    sequenceStudy(studyId): study =>
      canActAsOwner(study, who.u).flatMap: asOwner =>
        userApi
          .me(who.u)
          .flatMapz: me =>
            given Me = me
            asOwner
              .option(data.settings)
              .so: settings =>
                val newStudy = study.copy(
                  name = data.studyName | study.name,
                  flair = data.flair.flatMap(flairApi.set),
                  settings = settings,
                  visibility = data.visibility,
                  description = settings.description.option:
                    study.description.filter(_.nonEmpty) | "-"
                )
                (newStudy != study).so:
                  for _ <- studyRepo.updateSomeFields(newStudy)
                  yield sendTo(study.id)(_.reloadAll)

  def delete(study: Study) =
    sequenceStudy(study.id): study =>
      for
        chapterIds <- chapterRepo.idsByStudyWithServerEval(study.id, true)
        _ <- studyRepo.delete(study)
        _ <- chapterRepo.deleteByStudy(study)
      yield
        Bus.pub(lila.core.fishnet.Bus.StudyChapterOrphan(chapterIds))
        Bus.pub(lila.core.study.RemoveStudy(study.id))

  def deleteById(id: StudyId) =
    studyRepo.byId(id).flatMap(_.so(delete))

  def deletePrivateByOwner(userId: UserId): Funit = for
    studyIds <- studyRepo.deletePrivateByOwner(userId)
    _ <- studyIds.sequentiallyVoid: studyId =>
      for chapterIds <- chapterRepo.idsByStudyWithServerEval(studyId, true)
      yield Bus.pub(lila.core.fishnet.Bus.StudyChapterOrphan(chapterIds))
    _ <- chapterRepo.deleteByStudyIds(studyIds)
  yield ()

  def like(studyId: StudyId, v: Boolean)(who: Who): Funit =
    studyRepo.like(studyId, who.u, v).map { likes =>
      sendTo(studyId)(_.setLiking(Study.Liking(likes, v), who))
      if v then
        studyRepo
          .byId(studyId)
          .foreach:
            _.filter(_.isPublic).foreach { study =>
              lila.common.Bus.pub(Propagate(StudyLike(who.u, study.id, study.name)).toFollowersOf(who.u))
            }
    }

  def chapterIdNames(studyIds: List[StudyId]): Fu[Map[StudyId, Vector[Chapter.IdName]]] =
    chapterRepo.idNamesByStudyIds(studyIds, Study.maxChapters.value)

  def withLiked(me: Option[User])(studies: Seq[Study]): Fu[Seq[Study.WithLiked]] =
    me.so: u =>
      studyRepo.filterLiked(u, studies.map(_.id))
    .map: liked =>
        studies.map: study =>
          Study.WithLiked(study, liked(study.id))

  def analysisRequest(
      studyId: StudyId,
      chapterId: StudyChapterId,
      userId: UserId,
      official: Boolean = false
  ): Funit =
    sequenceStudyWithChapter(studyId, chapterId):
      case Study.WithChapter(study, chapter) =>
        Contribute(userId, study):
          serverEvalRequester(study, chapter, userId, official)

  // only for official broadcasts
  def analysisRequestAllChapters(studyId: StudyId): Funit =
    studyRepo
      .byId(studyId)
      .flatMapz: study =>
        for
          chapterIds <- chapterRepo.idsByStudyWithServerEval(studyId, false)
          _ <- chapterIds.sequentiallyVoid: chapterId =>
            analysisRequest(studyId, chapterId, study.ownerId, official = true)
        yield ()

  def deleteAllChapters(studyId: StudyId, by: User) =
    sequenceStudy(studyId): study =>
      Contribute(by.id, study):
        for
          chapterIds <- chapterRepo.idsByStudyWithServerEval(study.id, true)
          _ <- chapterRepo.deleteByStudy(study)
          _ = Bus.pub(lila.core.fishnet.Bus.StudyChapterOrphan(chapterIds))
        yield preview.invalidate(study.id)

  def becomeAdmin(studyId: StudyId)(using me: MyId): Funit =
    sequenceStudy(studyId): study =>
      for _ <- inviter.becomeAdmin(me)(study)
      yield Bus.pub(StudyMembers.OnChange(study))

  private def sameFen(a: Fen.Full, b: Fen.Full, strict: Boolean): Boolean =
    if strict then a == b else a.simple == b.simple

  private def findContinuationInRoot(
      root: lila.tree.Root,
      targetFen: Fen.Full,
      strict: Boolean
  ): Option[Branches] =
    if sameFen(root.fen, targetFen, strict) then root.children.some
    else findContinuationInBranches(root.children, targetFen, strict)

  private def findContinuationInBranches(
      branches: Branches,
      targetFen: Fen.Full,
      strict: Boolean
  ): Option[Branches] =
    branches.toList.collectFirstSome: branch =>
      if sameFen(branch.fen, targetFen, strict) then branch.children.some
      else findContinuationInBranches(branch.children, targetFen, strict)

  private def mergeChapterPgnContinuation(
      chapter: Chapter,
      path: UciPath,
      continuation: Branches
  ): Option[Chapter] =
    chapter
      .updateRoot: root =>
        if path.isEmpty then
          root.copy(children = root.children.mergeBranchesPreferExisting(continuation)).some
        else
          root.withChildren(
            _.updateAt(
              path,
              node => node.copy(children = node.children.mergeBranchesPreferExisting(continuation))
            )
          )
      .map(_.copy(serverEval = None).updateDenorm)

  private def unreasonableBranching(node: lila.tree.Node): Boolean =
    val children = node.children.toList
    children.lengthCompare(10) > 0 || children.exists(unreasonableBranching)

  private object setStudyUpdated:
    private val debouncer =
      scalalib.Debouncer[StudyId](scheduler.scheduleOnce(5.seconds, _), 64): studyId =>
        studyRepo.setUpdatedNow(studyId)
    def apply(studyId: StudyId): Unit = debouncer.push(studyId)
    def apply(study: Study): Unit = apply(study.id)

  private def reloadSriBecauseOf(
      study: Study,
      sri: Sri,
      chapterId: StudyChapterId,
      reason: Option["overweight"] = none
  ) =
    sendTo(study.id)(_.reloadSriBecauseOf(sri, chapterId, reason))

  def invalidateAndSendChapterPreviews(study: Study) =
    preview.invalidate(study.id)
    for previews <- preview.jsonList(study.id)
    do sendTo(study.id)(_.sendChapterPreviews(previews))

  private def canActAsOwner(study: Study, userId: UserId): Fu[Boolean] =
    fuccess(study.isOwner(userId)) >>| studyRepo.isAdminMember(study, userId) >>|
      userApi.byId(userId).map(_.exists(Granter.ofUser(_.StudyAdmin)))

  private def Contribute[A: Zero](userId: UserId, study: Study)(f: => A): A =
    study.canContribute(userId).so(f)

  // work around circular dependency
  private var socket: Option[StudySocket] = None
  private[study] def registerSocket(s: StudySocket) = socket = s.some
  private def sendTo(studyId: StudyId)(f: StudySocket => StudyId => Unit): Unit =
    socket.foreach: s =>
      f(s)(studyId)
