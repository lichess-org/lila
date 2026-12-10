package lila.common

import play.api.data.Forms.*
import play.api.data.format.Formats.*
import play.api.data.format.Formatter
import play.api.data.validation.{ Constraint, Constraints }
import play.api.data.{ FieldMapping, Form as PlayForm, FormError, Mapping, validation as V }
import scalalib.Iso

import java.lang
import java.time.{ LocalDate, LocalDateTime, ZoneId }
import scala.util.Try

object Form:

  type Options[A] = Iterable[(A, String)]

  def readonly[A](value: A): Mapping[A] = of(using formatter.readonly(value))

  def options(it: Iterable[Int], pattern: String): Options[Int] =
    it.map: d =>
      d -> (pluralize(pattern, d).format(d))

  def options(it: Iterable[Int], transformer: Int => Int, pattern: String): Options[Int] =
    it.map: d =>
      d -> (pluralize(pattern, transformer(d)).format(transformer(d)))

  def options(it: Iterable[Int], code: String, pattern: String): Options[String] =
    it.map: d =>
      s"$d$code" -> (pluralize(pattern, d).format(d))

  def options(it: Iterable[Int], format: Int => String): Options[Int] =
    it.map: d =>
      d -> format(d)

  def optionsDouble(it: Iterable[Double], format: Double => String): Options[Double] =
    it.map: d =>
      d -> format(d)

  def pairOf(o: String): PairOf[String] = (o, o)

  def mustBeOneOf[A](choices: Iterable[A]) = s"Must be one of: ${choices.mkString(", ")}"

  def numberIn(choices: Options[Int]) =
    number.verifying(mustBeOneOf(choices.map(_._1)), hasKey(choices, _))

  def numberIn(choices: Set[Int]) =
    number.verifying(mustBeOneOf(choices), choices.contains)

  def numberIn(choices: Seq[Int]) =
    number.verifying(mustBeOneOf(choices), choices.contains)

  def numberInDouble(choices: Options[Double]) =
    of[Double].verifying(mustBeOneOf(choices.map(_._1)), hasKey(choices, _))

  def numberInDouble(values: Seq[Double]) =
    of[Double].verifying(mustBeOneOf(values), v => values.contains(v))

  def stringIn[A](choices: Seq[A])(key: A => String): Mapping[A] =
    stringIn(choices.map(key).toSet).transform[A](str => choices.find(c => str == key(c)).get, key)

  def idWithSyncUniqueCheck[Id](size: Int, fixed: Option[Id])(exists: Id => Fu[Boolean])(using
      sr: StringRuntime[Id],
      rs: SameRuntime[String, Id]
  ): Mapping[Id] =
    val field = text(minLength = size, maxLength = size)
      .verifying("IDs must be made of ASCII letters and numbers", id => """(?i)^[a-z\d]+$""".r.matches(id))
      .into[Id]
    fixed match
      case Some(fixedId) => field.verifying("The ID cannot be changed now", _ == fixedId)
      case None =>
        field.verifying(
          "This ID is already in use",
          id => !scala.concurrent.Await.result(exists(id), 1.second)
        )

  def empty[T]: FieldMapping[Option[T]] =
    given Formatter[Option[T]] = new:
      def bind(key: String, data: Map[String, String]) = Right(None)
      def unbind(key: String, value: Option[T]) = Map.empty
    FieldMapping()

  def trim(m: Mapping[String]) = m.transform[String](_.trim, identity)

  // trims and removes garbage chars before validation
  private def makeCleanTextFormatter(keepSymbols: Boolean): Formatter[String] = new:
    def bind(key: String, data: Map[String, String]) =
      data
        .get(key)
        .map(if keepSymbols then String.softCleanUp else String.fullCleanUp)
        .toRight(Seq(FormError(key, "error.required", Nil)))
    def unbind(key: String, value: String) = Map(key -> String.normalize(value.trim))
  val cleanTextFormatter: Formatter[String] = makeCleanTextFormatter(keepSymbols = false)
  val cleanTextFormatterWithSymbols: Formatter[String] = makeCleanTextFormatter(keepSymbols = true)

  val cleanText: Mapping[String] = of(using cleanTextFormatter)
  val cleanTextWithSymbols: Mapping[String] = of(using cleanTextFormatterWithSymbols)

  val nonEmptyOrSpace = V.Constraint[String]: t =>
    if t.linesIterator.exists(_.stripLineEnd.exists(!_.isWhitespace)) then V.Valid
    else V.Invalid(V.ValidationError("error.required"))

  private def addLengthConstraints(m: Mapping[String], minLength: Int, maxLength: Int) =
    (minLength, maxLength) match
      case (min, Int.MaxValue) => m.verifying(Constraints.minLength(min))
      case (0, max) => m.verifying(Constraints.maxLength(max))
      case (min, max) => m.verifying(Constraints.minLength(min), Constraints.maxLength(max))

  def cleanText(minLength: Int = 0, maxLength: Int = Int.MaxValue): Mapping[String] =
    addLengthConstraints(cleanText, minLength, maxLength)

  val cleanNonEmptyText: Mapping[String] = cleanText.verifying(nonEmptyOrSpace)
  def cleanNonEmptyText(minLength: Int = 0, maxLength: Int = Int.MaxValue): Mapping[String] =
    cleanText(minLength, maxLength).verifying(nonEmptyOrSpace)

  def cleanTextWithSymbols(minLength: Int = 0, maxLength: Int = Int.MaxValue): Mapping[String] =
    addLengthConstraints(cleanTextWithSymbols, minLength, maxLength)

  def cleanFewSymbolsText(
      minLength: Int = 0,
      maxLength: Int = Int.MaxValue,
      maxSymbols: Int = 0
  ): Mapping[String] =
    cleanTextWithSymbols(minLength, maxLength).verifying(fewSymbolsConstraint(maxSymbols))

  def cleanFewSymbolsAndNonEmptyText(
      minLength: Int = 0,
      maxLength: Int = Int.MaxValue,
      maxSymbols: Int = 0
  ): Mapping[String] =
    cleanFewSymbolsText(minLength, maxLength, maxSymbols).verifying(nonEmptyOrSpace)

  private val eventNameConstraint = Constraints.pattern(
    regex = """[\p{L}\p{N}-\s:.,;'°ª\+]+""".r,
    error = "Invalid characters; only letters, numbers, and common punctuation marks are accepted."
  )

  private val symbolsRegex =
    raw"[\p{So}\p{block=Emoticons}\p{block=Miscellaneous Symbols and Pictographs}\p{block=Supplemental Symbols and Pictographs}]".r

  def fewSymbolsConstraint(maxSymbols: Int): V.Constraint[String] = V.Constraint[String] { t =>
    if symbolsRegex.findAllMatchIn(t).size > maxSymbols then
      V.Invalid(
        V.ValidationError(s"Must not contain more than $maxSymbols emojis or other symbols")
      )
    else V.Valid
  }

  val slugConstraint: V.Constraint[String] =
    Constraints.pattern(
      regex = """[\w-]+""".r,
      error = "Invalid characters; only letters, numbers, and dashes are accepted."
    )

  def eventName(minLength: Int, maxLength: Int, verifiedUser: Boolean) =
    addLengthConstraints(cleanText, minLength, maxLength).verifying(
      eventNameConstraint,
      mustNotContainLichess(verifiedUser)
    )

  object mustNotContainLichess:
    // \u0131\u0307 is ı (\u0131) with an i dot (\u0307)
    private val regex = "(?iu)l(?:[i\u0456]|\u0131\u0307?)[c\u0441][h\u04bb][e\u0435][s\u0455]".r
    def apply(verifiedUser: Boolean) = Constraint[String]: t =>
      if regex.find(t) && !verifiedUser then V.Invalid(V.ValidationError("Must not contain \"lichess\""))
      else V.Valid

  def stringIn(choices: Options[String]) =
    text.verifying(mustBeOneOf(choices.map(_._1)), hasKey(choices, _))

  def stringIn(choices: Set[String]) =
    text.verifying(mustBeOneOf(choices), choices.contains)

  def typeIn[A: Formatter](choices: Set[A]) =
    of[A].verifying(mustBeOneOf(choices), choices.contains)

  def tolerantBoolean = of[Boolean](using formatter.tolerantBooleanFormatter)

  def hasKey[A](choices: Options[A], key: A) = choices.exists(_._1 == key)

  def trueish(v: Int) = v == 1
  def trueish(v: String) = v == "1" || v == "true" || v == "True" || v == "on" || v == "yes"

  def defaulting[A](m: Mapping[A], default: A) =
    optional(m).transform(_ | default, some)

  object color:
    val mapping: Mapping[Color] = trim(text)
      .verifying(Color.all.map(_.name).contains)
      .transform[Color](c => Color.fromWhite(c == "white"), _.name)

  private def pluralize(pattern: String, nb: Int) =
    pattern.replace("{s}", if nb == 1 then "" else "s")

  given intBase: Formatter[Int] = intFormat
  given strBase: Formatter[String] = stringFormat
  given boolBase: Formatter[Boolean] = booleanFormat

  object formatter:
    def string[A <: String](to: String => A): Formatter[A] = strBase.transform(to, identity)
    def stringFormatter[A](from: A => String, to: String => A): Formatter[A] = strBase.transform(to, from)
    def stringOptionFormatter[A](from: A => String, to: String => Option[A]): Formatter[A] = new:
      def bind(key: String, data: Map[String, String]) = strBase.bind(key, data).flatMap { str =>
        to(str).toRight(Seq(FormError(key, s"Invalid value: $str", Nil)))
      }
      def unbind(key: String, value: A) = strBase.unbind(key, from(value))
    def stringTryFormatter[A](
        from: String => Either[String, A],
        to: A => String = (a: A) => a.toString
    ): Formatter[A] =
      new:
        def bind(key: String, data: Map[String, String]) = strBase
          .bind(key, data)
          .flatMap: bound =>
            from(bound).left.map: err =>
              Seq(FormError(key, err, Nil))
        def unbind(key: String, value: A) = strBase.unbind(key, to(value))
    def int[A <: Int](to: Int => A): Formatter[A] = intBase.transform(to, identity)
    def intFormatter[A](from: A => Int, to: Int => A): Formatter[A] = intBase.transform(to, from)
    def intOptionFormatter[A](from: A => Int, to: Int => Option[A]): Formatter[A] = new:
      def bind(key: String, data: Map[String, String]) = strBase.bind(key, data).flatMap { str =>
        str.toIntOption.flatMap(to).toRight(Seq(FormError(key, s"Invalid value: $str", Nil)))
      }
      def unbind(key: String, value: A) = strBase.unbind(key, from(value).toString)
    val tolerantBooleanFormatter: Formatter[Boolean] = new Formatter[Boolean]:
      override val format = Some(("format.boolean", Nil))
      def bind(key: String, data: Map[String, String]) =
        Right(data.getOrElse(key, "false")).flatMap { v =>
          Right(trueish(v))
        }
      def unbind(key: String, value: Boolean) = Map(key -> value.toString)
    def readonly[A](value: A): Formatter[A] = new Formatter[A]:
      def bind(key: String, data: Map[String, String]) = Right(value)
      def unbind(key: String, _unused: A) = Map(key -> value.toString)

  object constraint:
    def minLength[A](from: A => String)(length: Int): Constraint[A] =
      Constraint[A]("constraint.minLength", length) { o =>
        if from(o).lengthIs >= length then V.Valid
        else V.Invalid(V.ValidationError("error.minLength", length))
      }
    def maxLength[A](from: A => String)(length: Int): Constraint[A] =
      Constraint[A]("constraint.maxLength", length) { o =>
        if from(o).lengthIs <= length then V.Valid
        else V.Invalid(V.ValidationError("error.maxLength", length))
      }

  object fen:
    import chess.format.Fen
    val mapping = trim(of[String]).into[Fen.Full]
    def playable(strict: Boolean) = mapping
      .verifying("Invalid position", fen => Fen.read(fen).exists(_.playable(strict)))
      .transform[Fen.Full](if strict then truncateMoveNumber else identity, identity)
    val playableStrict = playable(strict = true)
    def truncateMoveNumber(fen: Fen.Full) =
      Fen.readWithMoveNumber(fen).fold(fen) { g =>
        if g.fullMoveNumber >= chess.FullMoveNumber(150) then
          Fen.write(g.copy(fullMoveNumber = g.fullMoveNumber.map(_ % 100))) // keep the start ply low
        else fen
      }

  object url:
    import io.mola.galimatias.URL
    given Formatter[URL] = formatter.stringTryFormatter: s =>
      lila.common.url.parse(s).toEither.fold(err => Left(s"Invalid URL: ${err.getMessage}"), Right(_))
    val field: Mapping[URL] = of[URL]

  object timeZone:
    given Formatter[ZoneId] = formatter.stringTryFormatter(
      from = s => Try(ZoneId.of(s)).fold(err => Left(err.getMessage), Right(_)),
      to = _.getId
    )
    val field: Mapping[ZoneId] = of[ZoneId]

  object username:
    val historicalConstraints = Seq(
      Constraints.minLength(2),
      Constraints.maxLength(30),
      Constraints.pattern(regex = UserName.historicalRegex, error = "usernameCharsInvalid")
    )
    val historicalField: Mapping[UserStr] = trim(text).verifying(historicalConstraints*).into[UserStr]
    val idField: Mapping[UserId] = historicalField.transform[UserId](_.id, _.userStr)

  object playerTitle:
    import chess.PlayerTitle
    given Formatter[PlayerTitle] =
      formatter.stringTryFormatter(s => PlayerTitle.get(s).toRight("Invalid title"))
    val field = of[PlayerTitle]

  object fideId:
    import chess.FideId
    given Formatter[FideId] =
      val urlRegex = """(?:lichess\.org/fide|fide\.com/profile)/(\d+)""".r.unanchored
      formatter.stringTryFormatter(s =>
        s.toIntOption match
          case Some(i) => Right(FideId(i))
          case None =>
            s match
              case urlRegex(id) => Right(FideId(id.toInt))
              case _ => Left("Invalid FIDE ID")
      )
    val field = of[FideId]

  object byColor:
    import chess.ByColor
    def mappingOf[A](a: Mapping[A]): Mapping[ByColor[A]] =
      mapping("white" -> a, "black" -> a)(ByColor.apply)(unapply)

  object tagifyValues:
    // [{"value":"neio"},{"value":"lizen1"}]"
    import play.api.libs.json.{ Json, JsArray, JsObject, Reads }
    private def parse[A: Reads](key: String)(json: String): Either[String, List[A]] =
      if json.trim.isEmpty then Right(Nil)
      else
        val parsed = Json.parse(json)
        if parsed.asOpt[JsArray].exists(_.value.sizeIs > 300) then Left("Too many")
        else
          val found =
            for objs <- parsed.validate[List[JsObject]].asOpt
            yield objs.flatMap(_.get[A](key))
          found.toRight("Invalid JSON")
    def field[A: Reads, B](key: String)(read: List[A] => B): Mapping[B] =
      of[List[A]](using formatter.stringTryFormatter(parse[A](key), _ => "")).transform[B](read, _ => Nil)

  given autoFormat[A, T](using
      sr: SameRuntime[A, T],
      rs: SameRuntime[T, A],
      base: Formatter[A]
  ): Formatter[T] with
    def bind(key: String, data: Map[String, String]) = base.bind(key, data).map(sr.apply)
    def unbind(key: String, value: T) = base.unbind(key, rs(value))

  given Formatter[chess.variant.Variant] =
    import chess.variant.Variant
    formatter.stringFormatter[Variant](_.key.value, str => Variant.orDefault(Variant.LilaKey(str)))

  given Formatter[PerfKey] = formatter.stringOptionFormatter[PerfKey](_.value, PerfKey(_))
  val perfKey: Mapping[PerfKey] = typeIn[PerfKey](PerfKey.all)

  extension [A](f: Formatter[A])
    def transform[B](to: A => B, from: B => A): Formatter[B] = new:
      def bind(key: String, data: Map[String, String]) = f.bind(key, data).map(to)
      def unbind(key: String, value: B) = f.unbind(key, from(value))
    def into[B](using sr: SameRuntime[A, B], rs: SameRuntime[B, A]): Formatter[B] =
      transform(sr.apply, rs.apply)

  extension [A](m: Mapping[A])
    def into[B](using sr: SameRuntime[A, B], rs: SameRuntime[B, A]): Mapping[B] =
      m.transform(sr.apply, rs.apply)
    def iso[B](using iso: Iso[A, B]): Mapping[B] = m.transform(iso.from, iso.to)
    def partial[B](f2: B => A)(f1: PartialFunction[A, B]): Mapping[B] =
      m.verifying("Invalid value", f1.isDefinedAt).transform(f1, f2)

  extension [A](f: PlayForm[A]) def fillOption(o: Option[A]) = o.fold(f)(f.fill)

  object strings:
    def separator(sep: String) = of[List[String]](using
      formatter
        .stringFormatter[List[String]](_.mkString(sep), _.split(sep).map(_.trim).toList.filter(_.nonEmpty))
    )

  private val dateHumanFormatter =
    import java.time.format.*
    DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)

  def inTheFuture(m: Mapping[Instant], max: Instant = nowInstant.plusYears(11)) =
    m
      .verifying("The date must be set in the future", _.isAfterNow)
      .verifying(s"The date must be set before ${dateHumanFormatter.print(max)}", _.isBefore(max))

  object ISODate:
    val pattern = "yyyy-MM-dd"
    val format: Formatter[LocalDate] = localDateFormat(pattern)
    val mapping: Mapping[LocalDate] = of[LocalDate](using format)
  object ISODateTime:
    val format: Formatter[LocalDateTime] = new:
      val formatter = isoInstantFormatter
      def localDateTimeParse(data: String) = java.time.LocalDateTime.parse(data, formatter)
      def bind(key: String, data: Map[String, String]) =
        parsing(localDateTimeParse, "error.localDateTime", Nil)(key, data)
      def unbind(key: String, value: LocalDateTime) = Map(key -> formatter.print(value))
    val mapping: Mapping[LocalDateTime] = of[LocalDateTime](using format)
  private object ISOInstant:
    val format: Formatter[Instant] = ISODateTime.format.transform(_.instant, _.dateTime)
    val mapping: Mapping[Instant] = of[Instant](using format)
  object PrettyDateTime:
    val pattern = "yyyy-MM-dd HH:mm"
    val format: Formatter[LocalDateTime] = localDateTimeFormat(pattern, utcZone)
    val mapping: Mapping[LocalDateTime] = of[LocalDateTime](using format)
  object Timestamp:
    val format: Formatter[Instant] = new:
      def bind(key: String, data: Map[String, String]) = {
        for
          str <- stringFormat.bind(key, data)
          long <- Try(java.lang.Long.parseLong(str)).toEither
          instant <- Try(millisToInstant(long)).toEither
        yield instant
      }.left.map(_ => Seq(FormError(key, "Invalid timestamp", Nil)))
      def unbind(key: String, value: Instant) = stringFormat.unbind(key, value.toMillis.toString)
    val mapping: Mapping[Instant] = of[Instant](using format)
  object ISODateOrTimestamp:
    val format: Formatter[LocalDate] = new:
      def bind(key: String, data: Map[String, String]) =
        ISODate.format.bind(key, data).orElse(Timestamp.format.bind(key, data).map(_.date))
      def unbind(key: String, value: LocalDate) = ISODate.format.unbind(key, value)
    val mapping = of[LocalDate](using format)
  object ISOInstantOrTimestamp:
    val format: Formatter[Instant] = new:
      def bind(key: String, data: Map[String, String]) =
        ISOInstant.format.bind(key, data).orElse(Timestamp.format.bind(key, data))
      def unbind(key: String, value: Instant) = ISOInstant.format.unbind(key, value)
    val mapping: Mapping[Instant] = of[Instant](using format)
  final class LocalDateTimeOrTimestamp(zone: ZoneId):
    val localFormatter = java.time.format.DateTimeFormatter.ofPattern(PrettyDateTime.pattern)
    def localDateTimeParse(data: String) = LocalDateTime.parse(data, localFormatter)
    val format: Formatter[Instant] = new:
      def bind(key: String, data: Map[String, String]) =
        parsing(localDateTimeParse, "error.localDateTime", Nil)(key, data)
          .map(_.atZone(zone).toInstant)
          .orElse(Timestamp.format.bind(key, data))
      def unbind(key: String, value: Instant) =
        Map(key -> value.atZone(zone).toLocalDateTime.format(localFormatter))
    val mapping: Mapping[Instant] = of[Instant](using format)

  object SingleChange:
    case class Change[Model, A](field: String, mapping: Mapping[A], update: A => Model => Model):
      def form: PlayForm[A] = PlayForm(single(field -> mapping))

    def changing[Model, FieldsType, A](field: FieldsType => (String, Mapping[A]))(
        f: A => Model => Model
    )(using fieldsType: ValueOf[FieldsType]): Change[Model, A] =
      Change(field(fieldsType.value)._1, field(fieldsType.value)._2, f)
