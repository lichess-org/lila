package lila.ui

import play.api.i18n.Lang
import scalalib.model.Seconds

import java.time.format.{ DateTimeFormatter, FormatStyle, TextStyle }
import java.time.{ Duration, LocalDate, Month, YearMonth }

import lila.core.i18n.{ I18nKey, Translate, maxLangs }
import lila.ui.ScalatagsTemplate.*

trait DateHelper:
  self: StringHelper =>

  val datetimeAttr = attr("datetime")

  private val dateTimeFormatters = scalalib.ConcurrentMap[String, DateTimeFormatter](maxLangs)
  private val dateFormatters = scalalib.ConcurrentMap[String, DateTimeFormatter](maxLangs)
  private val dateFormattersShort = scalalib.ConcurrentMap[String, DateTimeFormatter](maxLangs)

  private val englishDateFormatter =
    DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)

  private def dateTimeFormatter(using lang: Lang): DateTimeFormatter =
    dateTimeFormatters.computeIfAbsentAlways(lang.code):
      DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(lang.toLocale)

  private def dateFormatter(using lang: Lang): DateTimeFormatter =
    dateFormatters.computeIfAbsentAlways(lang.code):
      DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(lang.toLocale)

  private def dateFormatterShort(using lang: Lang): DateTimeFormatter =
    dateFormattersShort.computeIfAbsentAlways(lang.code):
      DateTimeFormatter.ofLocalizedDate(FormatStyle.SHORT).withLocale(lang.toLocale)

  def showInstant(instant: Instant)(using t: Translate): String =
    dateTimeFormatter(using t.lang).print(instant)

  def showDate(instant: Instant)(using Translate): String = showDate(instant.date)

  def showDate(date: LocalDate)(using t: Translate): String =
    given lang: Lang = t.lang
    val dateString = dateFormatter.print(date)
    if lang.language == "ar" then dateString.replaceAll("\u200f", "") else dateString

  def showDateShort(instant: Instant)(using Translate): Frag = showDateShort(instant.date)
  def showDateShort(date: LocalDate)(using t: Translate): Frag =
    dateFormatterShort(using t.lang).print(date)

  def semanticDate(date: LocalDate)(using t: Translate): Tag =
    timeTag(datetimeAttr := date.toString)(showDate(date))

  def showYearMonth(month: YearMonth)(using lang: Lang): String =
    val formatter = DateTimeFormatter.ofPattern("yyyy/MM").withLocale(lang.toLocale)
    month.format(formatter)

  def showMonth(m: Month)(using lang: Lang): String =
    m.getDisplayName(TextStyle.FULL, lang.locale)

  def showEnglishDate(instant: Instant): String = englishDateFormatter.print(instant)

  def semanticDate(instant: Instant)(using t: Translate): Tag =
    timeTag(
      datetimeAttr := isoDateTime(instant),
      title := s"${showInstant(instant)} UTC"
    )(showDate(instant))

  def showMinutes(minutes: Int)(using t: Translate): String =
    t.translator.duration(Duration.ofMinutes(minutes))(using t.lang)

  def isoDateTime(instant: Instant): String = isoDateTimeFormatter.print(instant)

  private val oneDayMillis = 1000 * 60 * 60 * 24

  def momentFromNow(
      instant: Instant,
      alwaysRelative: Boolean = false,
      once: Boolean = false,
      short: Boolean = false
  ): Tag =
    if !alwaysRelative && (instant.toMillis - nowMillis) > oneDayMillis then
      absClientInstantEmpty(instant)(nbsp)
    else
      timeTag(
        cls := s"timeago${once.so(" once")}${short.so(" short")}",
        datetimeAttr := isoDateTime(instant)
      )

  def pastMomentWithPreload(instant: Instant)(using Translate): Frag =
    momentFromNow(instant)(pastMomentServerText(instant))

  def absClientInstant(instant: Instant)(using Translate): Tag =
    absClientInstantEmpty(instant)(showInstant(instant))

  private def absClientInstantEmpty(instant: Instant): Tag =
    timeTag(cls := "timeago abs", datetimeAttr := isoDateTime(instant))

  def momentFromNowOnce(instant: Instant): Tag = momentFromNow(instant, once = true)

  def secondsFromNow(seconds: Seconds, alwaysRelative: Boolean = false): Tag =
    momentFromNow(nowInstant.plusSeconds(seconds.value), alwaysRelative)

  def pastMomentServer(instant: Instant)(using Translate): Frag =
    timeTag(title := s"${showInstant(instant)} UTC")(pastMomentServerText(instant))

  def pastMomentServerText(instant: Instant)(using Translate): String =
    val seconds = (nowSeconds - instant.toMillis / 1000).toInt.atLeast(0)
    val minutes = seconds / 60
    val hours = minutes / 60
    val days = hours / 24
    lazy val weeks = days / 7
    lazy val months = days / 30
    lazy val years = days / 365
    val preposition = " ago"
    if minutes == 0 then I18nKey.timeago.rightNow.txt()
    else if hours == 0 then s"${pluralize("minute", minutes)}$preposition"
    else if days < 2 then s"${pluralize("hour", hours)}$preposition"
    else if weeks == 0 then s"${pluralize("day", days)}$preposition"
    else if months == 0 then s"${pluralize("week", weeks)}$preposition"
    else if years == 0 then s"${pluralize("month", months)}$preposition"
    else s"${pluralize("year", years)}$preposition"

  def daysAgo(date: LocalDate)(using Translate): String =
    val today = nowInstant.date
    if date == today then I18nKey.site.today.txt()
    else if date == today.minusDays(1) then I18nKey.site.yesterday.txt()
    else pastMomentServerText(date.atStartOfDay.instant)

  def timeRemaining(instant: Instant): Tag =
    timeTag(cls := "timeago remaining", datetimeAttr := isoDateTime(instant))(nbsp)
