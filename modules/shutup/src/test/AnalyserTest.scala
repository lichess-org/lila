package lila.shutup

/* Some of the texts in this file are horrible.
 * We reject and condemn them. They are here so we can verify
 * that Lichess detects them, to help moderators keeping the site nice.
 */
class AnalyserTest extends munit.FunSuite:

  private def find(t: String) = Analyser(t).badWords
  private def grave(t: String) = Analyser(t).critical
  private def ratio(t: String) = Analyser(t).ratio

  test("critical"):
    assert(grave("gets cancer"))
    assert(grave("ki11 yourself"))
    assert(grave("kys"))
    assert(grave("kyskys"))
    assert(grave("kill you motherfucker"))
    assert(grave("kill your father"))
    assert(grave("suicidate"))

  test("find one bad word"):
    assertEquals(find("cheater"), List("cheater"))
    assertEquals(find("well fuck me"), List("fuck"))
    assertEquals(find("you chickens"), List("chickens"))

  test("find one bad word with punctuation"):
    assertEquals(find("fuck."), List("fuck"))
    assertEquals(find("well fuck! me"), List("fuck"))

  test("find many bad words"):
    assertEquals(find("fucked that shit"), List("fucked", "shit"))
    assertEquals(
      find("Beat them cunting nigger faggots with a communist dick"),
      List("cunting", "nigger", "faggots", "dick")
    )

  test("find many bad words with punctuation"):
    assertEquals(find("fucked? that shit!"), List("fucked", "shit"))

  test("find no bad words"):
    assertEquals(find(""), Nil)
    assertEquals(find("hello there"), Nil)
    assertEquals(find("on the ropes"), Nil)
    assertEquals(
      find:
        "A sonnet is a poetic form which originated in Italy; Giacomo Da Lentini is credited with its invention."
      ,
      Nil
    )
    assertEquals(find("computer analysis"), Nil)
    assertEquals(find("hangi"), Nil)
    assertEquals(find("Epstein Trump criminal heretic murderer felon traitor liar"), Nil)

  test("find badly spelled words"):
    assertEquals(find("cheatedd cheaterr chiter"), List("cheatedd", "cheaterr", "chiter"))
    assertEquals(find("kil u killl u pnis pusy quer"), List("kil u", "killl u", "pnis", "pusy", "quer"))
    assertEquals(find("foo ashole bar fuks"), List("ashole", "fuks"))
    assertEquals(find("faaaaaaaaagg faaaagot fag"), List("faaaaaaaaagg", "faaaagot", "fag"))

  test("find variants"):
    assertEquals(find("cunt kunt cunting kawa kunting"), List("cunt", "kunt", "cunting", "kunting"))
    assertEquals(
      find("@$$ as 4sh0l3 groid ky5 l0s3r n1g3r 53x"),
      List("ass", "ashole", "groid", "kys", "loser", "niger", "sex")
    )

  test("find plurals"):
    assertEquals(
      find("asses cunts kunts cuntings kawas kuntings"),
      List("asses", "cunts", "kunts", "cuntings", "kuntings")
    )

  test("find phrases"):
    assertEquals(find("I think you suck"), List("you suck"))
    assertEquals(find("you should suck my"), List("suck my"))
    assertEquals(find("neck your mom"), List("neck your mom"))
    assertEquals(find("murder you"), List("murder you"))

  test("50 shades of fuck"):
    assertEquals(
      find("fck fk fuck fuckk fuk fffuuk fucko fuckeds fektard feak fak phuk"),
      List("fck", "fk", "fuck", "fuckk", "fuk", "fffuuk", "fucko", "fuckeds", "fektard", "fak", "phuk")
    )

  test("compute ratio"):
    assertEquals(ratio("fuck that shit"), 2d / 3)
    assertEquals(ratio("Beat them cunting nigger faggots with a communist dick"), 12d / 9)
    assertEquals(ratio("hello there"), 0d)
    assertEquals(ratio(""), 0d)

  test("chessbot variations"):
    assertEquals(find("foo chessbot bar"), List("chessbot"))
    assertEquals(find("foo chess-bot bar"), List("chess-bot"))
    assertEquals(find("foo chess_bot bar"), List("chess_bot"))
    assertEquals(find("foo chess-bot.com bar"), List("chess-bot.com"))
    assertEquals(find("foo chess_bot_com bar"), List("chess_bot_com"))
    assertEquals(find("foo chessbotcom bar"), List("chessbotcom"))
    assertEquals(find("foo http://chess-bot.com bar"), List("chess-bot.com"))

  test("rat false positives"):
    assertEquals(find("test rat is rate some rates what rated"), List("rat"))

  test("french inflection"):
    assertEquals(find("blaireau connard f2p fdp"), List("blaireau", "connard", "f2p", "fdp"))

  test("german inflection"):
    assertEquals(find("feigling feiglinge hs"), List("feigling", "feiglinge", "hs"))

  test("hindi inflection"):
    assertEquals(find("laude krle"), List("laude krle"))

  test("portuguese"):
    assertEquals(find("lixo"), List("lixo"))

  test("spanish inflection"):
    assertEquals(
      find("hdp hdtpm madre chupapollas tonto"),
      List("hdp", "hdtpm", "madre", "chupapollas", "tonto")
    )

  test("arabizi"):
    assertEquals(
      find("kiss immak kosomak kess ekhtak sharmouta khara"),
      List("kiss immak", "kosomak", "kess ekhtak", "sharmouta", "khara")
    )

  test("russian chars"):
    assertEquals(find("sеx"), List("sex"))

  test("russian"):
    assertEquals(find("сука пидор пидорас пизда пиздюк"), List("сука", "пидор", "пидорас", "пизда", "пиздюк"))
    assertEquals(find("иди нах"), List("иди нах"))

  test("russian with punctuation"):
    assertEquals(find("сука! ?пизда"), List("сука", "пизда"))

  test("with punctuation"):
    assertEquals(find("nigger?"), List("nigger"))
    assertEquals(find("d|e in hel"), List("d|e in hel"))

  test("with slash and plural"):
    assertEquals(find("/Vigger"), List("vigger"))
    assertEquals(find("V/igger"), List("vigger"))
    assertEquals(find("n/gger"), List("ngger"))
    assertEquals(find("n\\gger"), List("n\\gger"))
    assertEquals(find("/vigger"), List("vigger"))
    assertEquals(find("I like /Viggers"), List("viggers"))

  test("i workaround with https://www.codetable.net/decimal/775"):
    assertEquals(find("ni̇gger"), List("nigger"))
