package lila.core

object Taktikon:

  private val upstreamBrand = "(?i)lichess(?:\\.org)?".r

  /** Remove legacy upstream brand mentions from text stored before the rebrand (tournament names). Only use
    * on our own content, never on text authored by users.
    */
  def cleanText(text: String): String = upstreamBrand.replaceAllIn(text, "Taktikon")

object TaktikonBots:

  case class Bot(level: Int, name: String)

  val all: List[Bot] = List(
    Bot(1, "Ярик"),
    Bot(2, "Далер"),
    Bot(3, "Тимофей"),
    Bot(4, "Котлета"),
    Bot(5, "Сфинкс Ричи"),
    Bot(6, "Максим"),
    Bot(7, "Механический Турок"),
    Bot(8, "Мяу-Тьюринг")
  )

  private val byLevel = all.map(bot => bot.level -> bot).toMap

  def name(level: Int): String = byLevel.get(level).fold(s"Бот $level")(_.name)
