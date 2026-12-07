package lila.core

object Taktikon:

  private val upstreamBrand = "(?i)lichess(?:\\.org)?".r

  /** Remove legacy upstream brand mentions from text stored before the rebrand (tournament names). Only use
    * on our own content, never on text authored by users.
    */
  def cleanText(text: String): String = upstreamBrand.replaceAllIn(text, "Taktikon")

object TaktikonBots:

  /** Fishnet/Stockfish currently only understands engine levels 1..maxEngineLevel. */
  val maxEngineLevel = 8

  /** Total number of selectable opponents. Levels above maxEngineLevel share the strongest engine. */
  val maxLevel = 10

  case class Bot(level: Int, name: String, id: String)

  val all: List[Bot] = List(
    Bot(1, "Ярик", "yarik"),
    Bot(2, "Далер", "daler"),
    Bot(3, "Тимофей", "timofey"),
    Bot(4, "Котлета", "kotleta"),
    Bot(5, "Сфинкс Ричи", "richi"),
    Bot(6, "Максим", "maksim"),
    Bot(7, "Механический Турок", "turk"),
    Bot(8, "Мяу-Тьюринг", "meow"),
    // Fishnet currently maps both new names to its strongest supported level, 8.
    Bot(9, "EL BULLET", "extra"),
    Bot(10, "EL DRIFTO", "extra")
  )

  val levels: List[Int] = all.map(_.level)

  private val byLevel = all.map(bot => bot.level -> bot).toMap

  def name(level: Int): String = byLevel.get(level).fold(s"Бот $level")(_.name)

  /** Clamp a requested level to what the engine understands. Extra levels share the strongest engine. */
  def engineLevel(level: Int): Int = math.max(1, math.min(level, maxEngineLevel))
