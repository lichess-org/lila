package lila.mod

import lila.report.Suspect

case class Modlog(
    mod: ModId, // or user acting on their own account
    user: Option[UserId],
    action: String,
    details: Option[String] = None,
    date: Instant = nowInstant,
    index: Option[String] = None,
    context: Option[Modlog.Context] = None
):
  def isLichess = mod.is(UserId.lichess)
  def onSelf = user.exists(_.is(mod))

  def notable = action != Modlog.terminateTournament
  def notableZulip = notable && !isLichess

  // only show actions not tied to a specific user
  def isForum = action match
    case Modlog.stickyTopic | Modlog.unstickyTopic | Modlog.postAsAnonMod | Modlog.editAsAnonMod |
        Modlog.openTopic | Modlog.closeTopic =>
      true
    case _ => false

  def indexAs(i: String) = copy(index = i.some)

  def showAction = action match
    case Modlog.alt => "mark as alt"
    case Modlog.unalt => "un-mark as alt"
    case Modlog.engine => "mark as engine"
    case Modlog.unengine => "un-mark as engine"
    case Modlog.booster => "mark as booster"
    case Modlog.unbooster => "un-mark as booster"
    case Modlog.deletePost => "delete forum post"
    case Modlog.disableTwoFactor => "disable 2fa"
    case Modlog.closeAccount => "close account"
    case Modlog.selfCloseAccount => "self close account"
    case Modlog.scheduleDelete => "schedule delete"
    case Modlog.deleteAccount => "delete account"
    case Modlog.reopenAccount => "reopen account"
    case Modlog.selfReopenAccount => "self reopen account"
    case Modlog.openTopic => "reopen topic"
    case Modlog.closeTopic => "close topic"
    case Modlog.showTopic => "show topic" // BC
    case Modlog.hideTopic => "unfeature topic" // BC
    case Modlog.stickyTopic => "sticky topic"
    case Modlog.unstickyTopic => "un-sticky topic"
    case Modlog.postAsAnonMod => "post as a lichess moderator"
    case Modlog.editAsAnonMod => "edit a lichess moderator post"
    case Modlog.setTitle => "set FIDE title"
    case Modlog.removeTitle => "remove FIDE title"
    case Modlog.setEmail => "set email address"
    case Modlog.setPassword => "set password"
    case Modlog.practiceConfig => "update practice config"
    case Modlog.deleteTeam => "delete team"
    case Modlog.disableTeam => "disable team"
    case Modlog.enableTeam => "enable team"
    case Modlog.terminateTournament => "terminate tournament"
    case Modlog.chatTimeout => "chat timeout"
    case Modlog.troll => "shadowban"
    case Modlog.untroll => "un-shadowban"
    case Modlog.isolate => "isolate"
    case Modlog.unisolate => "un-isolate"
    case Modlog.deleteComms => "delete chats and PMs"
    case Modlog.fullCommsExport => "export all comms"
    case Modlog.permissions => "set permissions"
    case Modlog.kickFromRankings => "kick from rankings"
    case Modlog.reportban => "reportban"
    case Modlog.unreportban => "un-reportban"
    case Modlog.rankban => "rankban"
    case Modlog.unrankban => "un-rankban"
    case Modlog.arenaBan => "ban from arenas"
    case Modlog.unArenaBan => "un-ban from arenas"
    case Modlog.prizeban => "prizeban"
    case Modlog.unprizeban => "un-prizeban"
    case Modlog.modMessage => "send message"
    case Modlog.cheatDetected => "game lost by cheat detection"
    case Modlog.cli => "run CLI command"
    case Modlog.garbageCollect => "garbage collect"
    case Modlog.streamerDecline => "decline streamer"
    case Modlog.streamerList => "list streamer"
    case Modlog.streamerUnlist => "unlist streamer"
    case Modlog.streamerFeature => "feature streamer" // BC
    case Modlog.streamerUnfeature => "unfeature streamer" // BC
    case Modlog.streamerTier => "set streamer tier"
    case Modlog.blogTier => "set blog tier"
    case Modlog.blogPostEdit => "edit blog post"
    case Modlog.teamKick => "kick from team"
    case Modlog.teamEdit => "edited team"
    case Modlog.setKidMode => "set kid mode"
    case Modlog.unsetKidMode => "unset kid mode"
    case Modlog.weakPassword => "log in with weak password"
    case Modlog.blankPassword => "blank password"
    case Modlog.blankedPassword => "log in attempt with blanked password"
    case Modlog.giftPatronMonth => "gift patron month"
    case Modlog.setCarouselSize => "set blog carousel size"
    case Modlog.imagePass => "approve flagged image"
    case Modlog.imagePurge => "purge flagged image"
    case Modlog.studyUnfeature => "unfeature study"
    case a => a

  override def toString = s"$mod $showAction $user $details"

object Modlog:

  case class UserEntry(user: UserId, action: String, date: Instant, details: Option[String]):
    def foreverClose = action == Modlog.closeAccount && details.exists(_.startsWith("forever"))

  case class Context(text: Option[String] = None, url: Option[String] = None, id: Option[String] = None)

  def apply(user: Option[UserId], action: String, details: Option[String])(using me: MyId): Modlog =
    Modlog(me.modId, user, action, details)

  def apply(user: Option[UserId], action: String)(using me: MyId): Modlog =
    Modlog(me.modId, user, action, none)

  def make(sus: Suspect, action: String, details: Option[String] = None, context: Option[Context] = None)(
      using me: MyId
  ): Modlog =
    Modlog(
      mod = me.modId,
      user = sus.user.id.some,
      action = action,
      details = details,
      context = context
    )

  def isWarning(e: Modlog) = e.action == Modlog.modMessage && e.details.exists(_.contains("Warning:"))

  val isSentence: Set[String] = Set(
    "alt",
    "engine",
    "booster",
    "troll",
    "isolate",
    "deleteComms",
    "closeAccount",
    "deletePost",
    "closeTopic",
    "hideTopic",
    "deleteTeam",
    "terminateTournament",
    "chatTimeout",
    "kickFromRankings",
    "reportban",
    "rankban",
    "arenaBan",
    "prizeban",
    "cheatDetected",
    "garbageCollect",
    "teamKick"
  )

  val isAccountSentence: Set[String] = Set(
    "alt",
    "engine",
    "booster",
    "troll",
    "isolate",
    "closeAccount",
    "reportban",
    "rankban",
    "arenaBan",
    "prizeban"
  )

  val isUndo: Set[String] =
    Set(
      "unalt",
      "reopen",
      "unengine",
      "unbooster",
      "untroll",
      "unisolate",
      "unreportban",
      "unrankban",
      "unprizeban"
    )

  val alt = "alt"
  val unalt = "unalt"
  val engine = "engine"
  val unengine = "unengine"
  val booster = "booster"
  val unbooster = "unbooster"
  val troll = "troll"
  val untroll = "untroll"
  val isolate = "isolate"
  val unisolate = "unisolate"
  val deleteComms = "deleteComms"
  val fullCommsExport = "fullCommsExport"
  val permissions = "permissions"
  val disableTwoFactor = "disableTwoFactor"
  val closeAccount = "closeAccount"
  val selfCloseAccount = "selfCloseAccount"
  val scheduleDelete = "scheduleDelete"
  val deleteAccount = "deleteAccount"
  val teacherCloseAccount = "teacherCloseAccount"
  val reopenAccount = "reopenAccount"
  val selfReopenAccount = "selfReopenAccount"
  val deletePost = "deletePost"
  val openTopic = "openTopic"
  val closeTopic = "closeTopic"
  val showTopic = "showTopic"
  val hideTopic = "hideTopic"
  val stickyTopic = "stickyTopic"
  val unstickyTopic = "unstickyTopic"
  val postAsAnonMod = "postAsAnonMod"
  val editAsAnonMod = "editAsAnonMod"
  val setTitle = "setTitle"
  val removeTitle = "removeTitle"
  val setEmail = "setEmail"
  val setPassword = "setPassword"
  val practiceConfig = "practiceConfig"
  val deleteTeam = "deleteTeam"
  val disableTeam = "disableTeam"
  val enableTeam = "enableTeam"
  val terminateTournament = "terminateTournament"
  val chatTimeout = "chatTimeout"
  val kickFromRankings = "kickFromRankings"
  val reportban = "reportban"
  val unreportban = "unreportban"
  val rankban = "rankban"
  val unrankban = "unrankban"
  val arenaBan = "arenaBan"
  val unArenaBan = "unArenaBan"
  val prizeban = "prizeban"
  val unprizeban = "unprizeban"
  val modMessage = "modMessage"
  val cheatDetected = "cheatDetected"
  val cli = "cli"
  val garbageCollect = "garbageCollect"
  val streamerDecline = "streamerDecline"
  val streamerList = "streamerList"
  val streamerUnlist = "streamerunlist"
  val streamerFeature = "streamerFeature" // BC
  val streamerUnfeature = "streamerUnfeature" // BC
  val streamerTier = "streamerTier"
  val blogTier = "blogTier"
  val blogPostEdit = "blogPostEdit"
  val teamKick = "teamKick"
  val teamEdit = "teamEdit"
  val setKidMode = "setKidMode"
  val unsetKidMode = "unsetKidMode"
  val weakPassword = "weakPassword"
  val blankPassword = "blankPassword"
  val blankedPassword = "blankedPassword"
  val giftPatronMonth = "giftPatronMonth"
  val setCarouselSize = "setCarouselSize"
  val imagePass = "imagePass"
  val imagePurge = "imagePurge"
  val studyUnfeature = "studyUnfeature"

  private val explainRegex = """^[\w-]{3,}+: (.++)$""".r
  def explain(e: Modlog) = e.index.has("team").so(~e.details) match
    case explainRegex(explain) => explain.some
    case _ => none
