package lila.user

import chess.IntRating
import chess.rating.glicko.Glicko
import reactivemongo.api.*
import reactivemongo.api.bson.*

import lila.core.perf.{ UserPerfs, UserWithPerfs }
import lila.core.user.WithPerf
import lila.db.dsl.{ *, given }
import lila.rating.{ Perf, PerfType, UserPerfs as defaults }

final class UserPerfsRepo(c: Coll)(using Executor) extends lila.core.user.PerfsRepo(c):

  import lila.rating.UserPerfs.userPerfsHandler
  import lila.rating.Perf.perfHandler
  import lila.rating.Glicko.glickoHandler

  def glickoField(perf: PerfKey) = s"$perf.gl"

  def byId[U: UserIdOf](u: U): Fu[UserPerfs] =
    coll.byId[UserPerfs](u.id).dmap(_ | defaults.default(u.id))

  def idsMap[U: UserIdOf](
      u: Seq[U],
      readPref: ReadPref
  ): Fu[Map[UserId, UserPerfs]] =
    coll.idsMap[UserPerfs, UserId](u.map(_.id), none, readPref)(_.id)

  def idsMap[U: UserIdOf](u: Seq[U], pk: PerfKey, readPref: ReadPref): Fu[Map[UserId, Perf]] =
    given BSONDocumentReader[(UserId, Perf)] = defaults.idPerfReader(pk)
    coll
      .find(inIds(u.map(_.id)), bdoc(pk.value -> true).some)
      .cursor[(UserId, Perf)](readPref)
      .listAll()
      .map(_.toMap)

  def perfsOf[U: UserIdOf](u: U): Fu[UserPerfs] =
    coll.byId[UserPerfs](u.id).dmap(_ | defaults.default(u.id))

  def perfsOf[U: UserIdOf](us: PairOf[U], primary: Boolean): Fu[PairOf[UserPerfs]] =
    val (x, y) = us
    idsMap(List(x, y), if primary then _.pri else _.sec).dmap: ps =>
      ps.getOrElse(x.id, defaults.default(x.id)) -> ps.getOrElse(
        y.id,
        defaults.default(y.id)
      )

  def withPerfs(u: User): Fu[UserWithPerfs] =
    perfsOf(u).dmap(UserWithPerfs(u, _))

  def withPerfs(us: PairOf[User], primary: Boolean): Fu[PairOf[UserWithPerfs]] =
    perfsOf(us, primary).dmap: (x, y) =>
      UserWithPerfs(us._1, y) -> UserWithPerfs(us._2, x)

  def withPerfs(us: Seq[User], readPref: ReadPref = _.sec): Fu[List[UserWithPerfs]] =
    idsMap(us, readPref).map: perfs =>
      us.view.map(u => lila.rating.UserWithPerfs(u, perfs.get(u.id))).toList

  private[user] def updatePerfs(prev: UserPerfs, cur: UserPerfs) =
    val diff = for
      pt <- PerfType.all
      if cur(pt).nb != prev(pt).nb
      bson <- summon[BSONWriter[Perf]].writeOpt(cur(pt))
    yield BSONElement(pt.key.value, bson)
    diff.nonEmpty.so(coll.update.one(bid(cur.id), bdoc("$set" -> bdoc(diff*)), upsert = true).void)

  def setManagedUserInitialPerfs(id: UserId) =
    coll.update.one(bid(id), defaults.defaultManaged(id), upsert = true).void
  def setBotInitialPerfs(id: UserId) =
    coll.update.one(bid(id), defaults.defaultBot(id), upsert = true).void

  def setInitialPerfs(u: UserWithPerfs, rating: IntRating) =
    coll.update.one(bid(u.id), lila.rating.UserPerfs.setInitialRating(u.perfs, rating), upsert = true).void

  def setPerf(userId: UserId, pk: PerfKey, perf: Perf): Funit =
    coll.update.one(bid(userId), set(pk.value -> perf), upsert = true).void

  def glicko(userId: UserId, perf: PerfKey): Fu[Option[Glicko]] =
    coll
      .find(bid(userId), bdoc(s"$perf.gl" -> true).some)
      .one[Bdoc]
      .dmap:
        _.flatMap(_.child(perf.value))
          .flatMap(_.getAsOpt[Glicko]("gl"))

  def addPuzRun(field: String, userId: UserId, score: Int): Funit =
    coll.update
      .one(
        bid(userId),
        inc(s"$field.runs" -> 1) ++
          bdoc("$max" -> bdoc(s"$field.score" -> score)),
        upsert = true
      )
      .void

  private def docPerf(doc: Bdoc, perfKey: PerfKey): Option[Perf] =
    doc.getAsOpt[Perf](perfKey.value)

  def perfOptionOf[U: UserIdOf](u: U, perfKey: PerfKey): Fu[Option[Perf]] =
    coll
      .find(
        bid(u.id),
        bdoc(perfKey.value -> true).some
      )
      .one[Bdoc]
      .dmap:
        _.flatMap(docPerf(_, perfKey))

  def perfOf[U: UserIdOf](u: U, perfKey: PerfKey): Fu[Perf] =
    perfOptionOf(u, perfKey).dmap(_ | Perf.default)

  def usingPerfOf[A, U: UserIdOf](u: U, perfKey: PerfKey)(f: Perf ?=> Fu[A]): Fu[A] =
    perfOf(u, perfKey)
      .flatMap: perf =>
        given Perf = perf
        f

  def perfOf(ids: Iterable[UserId], perfKey: PerfKey): Fu[Map[UserId, Perf]] = ids.nonEmpty.so:
    coll
      .find(
        inIds(ids),
        bdoc(perfKey.value -> true).some
      )
      .cursor[Bdoc]()
      .listAll()
      .map: docs =>
        for
          doc <- docs
          id <- doc.getAsOpt[UserId]("_id")
          perf <- docPerf(doc, perfKey)
        yield id -> perf
      .map: pairs =>
        val h = pairs.toMap
        ids.map(id => id -> h.getOrElse(id, Perf.default)).toMap

  def perfsOf(ids: Iterable[UserId]): Fu[Map[UserId, UserPerfs]] = ids.nonEmpty.so:
    coll.find(inIds(ids)).cursor[UserPerfs]().listAll().map(_.mapBy(_.id))

  def withPerf(users: List[User], perfKey: PerfKey): Fu[List[WithPerf]] =
    perfOf(users.map(_.id), perfKey).map: perfs =>
      users.map(u => u.withPerf(perfs.getOrElse(u.id, Perf.default)))

  def withPerf(user: User, perfKey: PerfKey): Fu[WithPerf] =
    perfOf(user.id, perfKey).dmap(user.withPerf)

  def withPerf(us: PairOf[User], perfKey: PerfKey, readPref: ReadPref): Fu[PairOf[WithPerf]] =
    perfOf(us, perfKey, readPref).dmap: (x, y) =>
      WithPerf(us._1, x) -> WithPerf(us._2, y)

  def perfOf[U: UserIdOf](us: PairOf[U], perfKey: PerfKey, readPref: ReadPref): Fu[PairOf[Perf]] =
    val (x, y) = us
    idsMap(List(x, y), perfKey, readPref).dmap: ps =>
      ps.getOrElse(x.id, Perf.default) -> ps.getOrElse(y.id, Perf.default)

  def perfOf(userId: UserId, pk: PerfKey): Fu[Perf] =
    coll
      .find(bid(userId), bdoc(pk.value -> true).some)
      .one[Bdoc]
      .dmap:
        _.flatMap(_.getAsOpt[Perf](pk.value)).getOrElse(Perf.default)

  def intRatingOf(userId: UserId, pk: PerfKey): Fu[IntRating] =
    perfOf(userId, pk).map(_.intRating)

  def dubiousPuzzle(id: UserId, puzzle: Perf): Fu[Boolean] =
    (puzzle.glicko.rating >= 2500).so:
      perfOptionOf(id, PerfType.Standard).map:
        _.forall(defaults.dubiousPuzzle(puzzle, _))

  object aggregate:
    val byId = lookup.simple(coll, "perfs", "_id", "_id")

    def byPk(pk: PerfKey): Bdoc =
      val pipe = List(bdoc("$project" -> bdoc(pk.value -> true)))
      lookup.simple(coll, "perfs", "_id", "_id", pipe)

    def readFirst[U: UserIdOf](root: Bdoc, u: U): UserPerfs =
      root
        .getAsOpt[List[UserPerfs]]("perfs")
        .flatMap(_.headOption)
        .getOrElse(defaults.default(u.id))

    def readFirst(root: Bdoc, pk: PerfKey): Perf = (for
      perfs <- root.getAsOpt[List[Bdoc]]("perfs")
      perfs <- perfs.headOption
      perf <- perfs.getAsOpt[Perf](pk.value)
    yield perf).getOrElse(Perf.default)

    def readFrom[U: UserIdOf](doc: Bdoc, u: U): UserPerfs =
      doc.asOpt[UserPerfs].getOrElse(defaults.default(u.id))

  export aggregate.{ byId as aggregateLookup, readFirst as aggregateReadFirst }
