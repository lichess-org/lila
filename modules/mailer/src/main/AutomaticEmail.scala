package lila.mailer

import play.api.i18n.Lang
import scalatags.Text.all.*

import lila.core.config.RouteUrl
import lila.core.i18n.I18nKey.emails as trans
import lila.core.i18n.Translator
import lila.core.lilaism.LilaException
import lila.core.misc.mailer.CorrespondenceOpponent
import lila.core.msg.SystemMsg

final class AutomaticEmail(
    userApi: lila.core.user.UserApi,
    mailer: Mailer,
    routeUrl: RouteUrl,
    lightUser: lila.core.user.LightUserApi
)(using Executor)(using translator: Translator):

  import Mailer.html.*

  val regards = """Regards,

The Taktikon team"""

  def welcomeEmail(user: User, email: EmailAddress)(using Lang): Funit =
    mailer.canSend.so:
      lila.mon.email.send.welcome.increment()
      val profileUrl = routeUrl(routes.User.show(user.username))
      val editUrl = routeUrl(routes.Account.profile)
      mailer.sendOrSkip:
        Mailer.Message(
          to = email,
          subject = trans.welcome_subject.txt(user.username),
          text = Mailer.txt.addServiceNote(trans.welcome_text.txt(profileUrl, editUrl)),
          htmlBody = standardEmail(
            trans.welcome_text.txt(profileUrl, editUrl)
          ).some
        )

  def welcomePM(user: User): Funit = fuccess:
    alsoSendAsPrivateMessage(user): lang =>
      given Lang = lang
      import lila.core.i18n.I18nKey as trans
      s"""${trans.onboarding.welcome.txt()}\n${trans.site.lichessPatronInfo.txt()}"""

  def emailAlreadyInUse(email: EmailAddress): Funit =
    given Lang = lila.core.i18n.defaultLang
    mailer.canSend.so:
      mailer.sendOrSkip:
        val text = """Sorry, but it's not possible to register a new account with this email address.
  If you already have an account linked to this email, you can try to log in with it, or reset your password if you forgot it."""
        Mailer.Message(
          to = email,
          subject = "Could not verify your new Taktikon account",
          text = text,
          htmlBody = standardEmail(text).some
        )

  def alreadyConfirmed(email: EmailAddress): Funit =
    given Lang = lila.core.i18n.defaultLang
    mailer.canSend.so:
      mailer.sendOrSkip:
        val text =
          """Your new Taktikon account has already been verified, so you can log in and start playing right away."""
        Mailer.Message(
          to = email,
          subject = "Your account is verified and ready to use",
          text = text,
          htmlBody = standardEmail(text).some
        )

  def onTitleSet(username: UserStr, title: chess.PlayerTitle): Funit = {
    for
      user <- userApi.byId(username).orFail(s"No such user $username")
      emailOption <- userApi.email(user.id)
      body = alsoSendAsPrivateMessage(user): _ =>
        s"""Hello,

Thank you for confirming your $title title on Taktikon.
It is now visible on your profile page: ${routeUrl(routes.User.show(user.username))}.

$regards
"""
      _ <- emailOption.so { email =>
        given Lang = userLang(user)
        mailer.sendOrSkip:
          Mailer.Message(
            to = email,
            subject = s"$title title confirmed on lichess.org",
            text = Mailer.txt.addServiceNote(body),
            htmlBody = standardEmail(body).some
          )
      }
    yield ()
  }.recover { case e: LilaException =>
    logger.info(e.message)
  }

  def onBecomeCoach(user: User): Funit =
    sendAsPrivateMessageAndEmail(user)(
      subject = _ => "Coach profile unlocked on lichess.org",
      body = _ => s"""Hello,

It is our pleasure to welcome you as a Taktikon coach.
Your coach profile awaits you on ${routeUrl(routes.Coach.edit)}.

$regards
"""
    )

  def onFishnetKey(userId: UserId, key: String): Funit =
    sendAsPrivateMessageAndEmail(userId)(
      subject = _ => "Your private fishnet key",
      body = _ =>
        s"""Hello,

This message contains your private fishnet key. Please treat it like a password. You can use the same key on multiple machines (even at the same time), but you should not share it with anyone.

Thank you very much for your help! Thanks to you, chess lovers all around the world will enjoy swift and powerful analysis for their games.

Your key is:

$key

$regards
"""
    )

  def onAppealReply(user: User): Funit =
    val url = routeUrl(routes.Appeal.home)
    sendAsPrivateMessageAndEmail(user)(
      subject = _ => "Appeal response on lichess.org",
      body = _ => s"""Hello,

Your appeal has received a response from the moderation team, to see it click here: $url

$regards
"""
    )

  def delete(user: User): Funit =
    val body =
      s"""Hello,

Following your request, the Taktikon account "${user.username}" will be deleted in 7 days from now.

$regards
"""
    userApi.emailOrPrevious(user.id).flatMapz { email =>
      given Lang = userLang(user)
      mailer.sendOrSkip:
        Mailer.Message(
          to = email,
          subject = "lichess.org account deletion",
          text = Mailer.txt.addServiceNote(body),
          htmlBody = standardEmail(body).some
        )
    }

  def onPatronNew(userId: UserId): Funit =
    userApi
      .byId(userId)
      .map:
        _.foreach: user =>
          alsoSendAsPrivateMessage(user)(
            body = _ =>
              s"""Thank you for supporting Taktikon!

Thank you for your donation to Taktikon - your patronage directly goes to keeping the site running and new features coming.
Taktikon is entirely funded by user's donations like yours, and we truly appreciate the help we're getting.
As a small token of our thanks, your account now has the awesome Patron wings!"""
          )

  def onPatronStop(userId: UserId): Funit =
    userApi
      .byId(userId)
      .map:
        _.foreach: user =>
          alsoSendAsPrivateMessage(user)(
            body = _ =>
              val helpUrl = routeUrl(routes.Cms.help)
              s"""End of Taktikon Patron subscription

Thank you for your support over the last month.
We appreciate all donations, being a small team relying entirely on generous donors like you!
If you're still interested in supporting us in other ways, you can see non-financial ways of supporting us here $helpUrl.
To make a new donation, head to ${routeUrl(routes.Plan.index())}."""
          )

  def onPatronGift(from: UserId, to: UserId, lifetime: Boolean): Funit =
    userApi
      .pair(from, to)
      .map:
        _.foreach: (from, to) =>
          val wings =
            if lifetime then "Lifetime Patron wings"
            else "Patron wings for one month"
          alsoSendAsPrivateMessage(from): _ =>
            s"""You gifted @${to.username} $wings. Thank you so much!"""
          alsoSendAsPrivateMessage(to): _ =>
            s"""@${from.username} gifted you $wings!"""

  def onPatronFree(dest: User): Unit =
    alsoSendAsPrivateMessage(dest)(
      body = _ => s"""Thank you for being an active member of our community!
As a token of our appreciation, you have been gifted Patron Wings for a month.
${routeUrl(routes.Plan.index())}"""
    )

  private[mailer] def dailyCorrespondenceNotice(
      userId: UserId,
      opponents: List[CorrespondenceOpponent]
  ): Funit =
    userApi.withEmails(userId).flatMapz { userWithEmail =>
      lightUser.preloadMany(opponents.flatMap(_.opponentId)) >>
        userWithEmail.emails.current
          .filterNot(_.isNoReply)
          .so: email =>
            given Lang = userLang(userWithEmail.user)
            val hello =
              "Hello and thank you for playing correspondence chess on Taktikon!"
            val disableSettingNotice =
              "You are receiving this email because you have correspondence email notification turned on. You can turn it off in your settings:"
            val disableLink =
              routeUrl(routes.Pref.form("notification")).map(_ + "#correspondence-email-notif")
            def gameUrl(op: CorrespondenceOpponent) = routeUrl(routes.Round.watcher(op.gameId, chess.White))
            mailer.sendOrSkip:
              Mailer.Message(
                to = email,
                subject = "Daily correspondence notice",
                text = Mailer.txt.addServiceNote {
                  s"""$hello

${opponents.map(opponent => s"${showGame(opponent)} $gameUrl").mkString("\n\n")}

$disableSettingNotice $disableLink"""
                },
                htmlBody = emailMessage(
                  p(hello),
                  opponents.map: opponent =>
                    li(
                      showGame(opponent),
                      Mailer.html.url(gameUrl(opponent), clickOrPaste = false)
                    ),
                  disableSettingNotice,
                  Mailer.html.url(disableLink),
                  serviceNote
                ).some
              )
    }

  private def showGame(opponent: CorrespondenceOpponent)(using Lang) =
    val opponentName = opponent.opponentId.fold("Anonymous")(lightUser.syncFallback(_).name)
    opponent.remainingTime.fold(s"It's your turn in your game with $opponentName:"): remainingTime =>
      s"You have ${translator.duration(remainingTime)} remaining in your game with $opponentName:"

  private def alsoSendAsPrivateMessage(user: User)(body: Lang => String): String =
    body(userLang(user)).tap: txt =>
      lila.common.Bus.pub(SystemMsg.standard(user.id, txt))

  private def sendAsPrivateMessageAndEmail(user: User)(subject: Lang => String, body: Lang => String): Funit =
    alsoSendAsPrivateMessage(user)(body).pipe: body =>
      userApi
        .email(user.id)
        .flatMapz: email =>
          given lang: Lang = userLang(user)
          mailer.sendOrSkip:
            Mailer.Message(
              to = email,
              subject = subject(lang),
              text = Mailer.txt.addServiceNote(body),
              htmlBody = standardEmail(body).some
            )

  private def sendAsPrivateMessageAndEmail[U: UserIdOf](
      to: U
  )(subject: Lang => String, body: Lang => String): Funit =
    userApi
      .byId(to)
      .flatMapz: user =>
        sendAsPrivateMessageAndEmail(user)(subject, body)

  private def userLang(user: User): Lang = user.realLang | lila.core.i18n.defaultLang
