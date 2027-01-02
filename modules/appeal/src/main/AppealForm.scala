package lila.appeal

import play.api.data.*
import play.api.data.Forms.*

import lila.common.Form.{ cleanNonEmptyText, cleanText, numberIn, options }

object AppealForm:

  val untilMonths = options(List(1, 2, 3, 4, 6, 9, 12, 15, 24, 36), "%d month{s}")
  val topicFilterChoices =
    ("all" :: (AppealTopic.values.filterNot(Set(AppealTopic.play, AppealTopic.legacy)).toList).map(_.key))
      .map(t => t -> t)

  val sleep = Form:
    single("months" -> optional(numberIn(untilMonths)))

  case class Data(text: String, accounts: Option[AccountsDisclosure] = None)

  val accountsTextMaxLength = 500

  private val accountsText: Mapping[String] =
    cleanText.transform(_.take(accountsTextMaxLength), identity)

  private val accountsMapping: Mapping[AccountsDisclosure] =
    mapping(
      "otherUsernames" -> optional(accountsText),
      "moreForgotten" -> boolean,
      "household" -> optional(accountsText)
    )(AccountsDisclosure.apply)(unapply)

  val form = makeForm(textRequired = true)
  def form(textRequired: Boolean) = makeForm(textRequired)
  private def makeForm(textRequired: Boolean) = Form:
    mapping(
      "text" -> (
        if textRequired then cleanNonEmptyText(minLength = 2, maxLength = Appeal.maxLength)
        else default(cleanText(maxLength = Appeal.maxLength), "")
      ),
      "accounts" -> optional(accountsMapping)
    )(Data.apply)(unapply)

  val modForm = Form:
    tuple(
      "text" -> cleanNonEmptyText,
      "close" -> optional(boolean),
      "dismiss" -> optional(boolean)
    )
