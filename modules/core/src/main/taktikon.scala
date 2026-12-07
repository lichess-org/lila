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

  /** Total number of selectable opponents. Levels above maxEngineLevel are provisional. */
  val maxLevel = 12

  case class Bot(level: Int, name: String, id: String, provisional: Boolean = false)

  val all: List[Bot] = List(
    Bot(1, "Ярик", "yarik"),
    Bot(2, "Далер", "daler"),
    Bot(3, "Тимофей", "timofey"),
    Bot(4, "Котлета", "kotleta"),
    Bot(5, "Сфинкс Ричи", "richi"),
    Bot(6, "Максим", "maksim"),
    Bot(7, "Механический Турок", "turk"),
    Bot(8, "Мяу-Тьюринг", "meow"),
    // Provisional opponents for the extra levels; names/art are not final yet.
    Bot(9, "Бот 9", "extra", provisional = true),
    Bot(10, "Бот 10", "extra", provisional = true),
    Bot(11, "Бот 11", "extra", provisional = true),
    Bot(12, "Бот 12", "extra", provisional = true)
  )

  val levels: List[Int] = all.map(_.level)

  private val byLevel = all.map(bot => bot.level -> bot).toMap

  def name(level: Int): String = byLevel.get(level).fold(s"Бот $level")(_.name)

  /** Clamp a requested level to what the engine understands. Extra levels share the strongest engine. */
  def engineLevel(level: Int): Int = math.max(1, math.min(level, maxEngineLevel))
