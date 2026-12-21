package lila.plan

import play.api.i18n.Lang
import reactivemongo.api.*
import scalalib.paginator.Paginator

import lila.common.Bus
import lila.core.LightUser
import lila.core.config.{ RouteUrl, Secret }
import lila.core.net.IpAddress
import lila.core.plan.{ PatronColor, PatronColorChoice }
import lila.db.dsl.{ *, given }
import lila.db.paginator.Adapter
import lila.memo.CacheApi.*
import lila.ui.Context

final class PlanApi(
    stripeClient: StripeClient,
    payPalClient: PayPalClient,
    mongo: PlanMongo,
    notifier: PlanNotifier,
    userApi: lila.core.user.UserApi,
    lightUserApi: lila.core.user.LightUserApi,
    cacheApi: lila.memo.CacheApi,
    payPalIpnKey: Secret,
    monthlyGoalApi: MonthlyGoalApi,
    currencyApi: CurrencyApi,
    pricingApi: PlanPricingApi,
    ip2proxy: lila.core.security.Ip2ProxyApi,
    routeUrl: RouteUrl
)(using Executor, Scheduler):

  import BsonHandlers.given
  import BsonHandlers.PatronHandlers.given
  import BsonHandlers.ChargeHandlers.given

  lila.common.Bus.sub[lila.core.user.UserDelete]: del =>
    for
      _ <- mongo.patron.delete.one(bid(del.id))
      _ <- mongo.charge.update.one(bdoc("userId" -> del.id), set("userId" -> UserId.ghost), multi = true)
    yield ()

  def switch(user: User, money: Money): Fu[StripeSubscription] =
    stripe
      .userCustomer(user)
      .flatMap:
        case None => fufail(s"Can't switch non-existent customer ${user.id}")
        case Some(customer) =>
          customer.firstSubscription match
            case None => fufail(s"Can't switch non-existent subscription of ${user.id}")
            case Some(sub) if sub.item.price.money == money => fuccess(sub)
            case Some(sub) => stripeClient.updateSubscription(sub, money)

  def cancel(user: User): Funit =
    cancelIfAny(user).flatMap:
      if _ then funit else fufail(s"Can't cancel non-existent customer ${user.id}")

  def cancelIfAny(user: User): Fu[Boolean] =
    def onCancel = for
      _ <- user.plan.lifetime.not.so(setDbUserPlan(user.mapPlan(_.disable)))
      _ <- mongo.patron.update.one(bid(user.id), unset("stripe", "payPal", "payPalCheckout", "expiresAt"))
      _ = logger.info(s"Canceled subscription of ${user.username}")
    yield true
    stripe
      .userCustomer(user)
      .flatMap:
        case Some(customer) =>
          customer.firstSubscription match
            case None => fufail(s"Can't cancel non-existent subscription of ${user.id}")
            case Some(sub) =>
              stripeClient.cancelSubscription(sub) >> onCancel
        case None =>
          payPal
            .userSubscription(user)
            .flatMap:
              case None => fuccess(false)
              case Some(sub) => payPalClient.cancelSubscription(sub) >> onCancel

  def setColorById(id: Int)(using me: Me): Funit =
    val color = for
      color <- PatronColor.map.get(id)
      tier <- me.patronTier
      if color.selectable(tier)
    yield PatronColorChoice(color)
    for _ <- userApi.setPlan(me, me.plan.copy(color = color).some)
    yield lightUserApi.invalidate(me.userId)

  object stripe:

    def getEvent = stripeClient.getEvent

    def onCharge(stripeCharge: StripeCharge): Funit =
      stripeCharge.customer match
        case None =>
          logger.info(s"Charge without customer: ${stripeCharge.id} ${~stripeCharge.description}")
          funit
        case Some(customerId) =>
          for
            patronOption <- customerIdPatron(customerId)
            giftTo <- stripeCharge.giftTo.so(userApi.byId)
            money = stripeCharge.amount.toMoney(stripeCharge.currency)
            usd <- currencyApi.toUsd(money)
            proxy <- stripeCharge.ip.traverse(ip2proxy.ofIp)
            charge = Charge.make(
              userId = patronOption.map(_.userId),
              giftTo = giftTo.map(_.id),
              stripe = Charge.Stripe(stripeCharge.id, customerId).some,
              money = money,
              usd = usd | Usd(0)
            )
            isLifetime <- pricingApi.isLifetime(money)
            _ <- addCharge(charge, stripeCharge.country)
            _ <- patronOption match
              case None =>
                logger.info(s"Charged anon customer $charge")
                funit
              case Some(prevPatron) =>
                logger.info(s"Charged proxy:${proxy.flatMap(_.name)} $charge $prevPatron")
                userApi.byId(prevPatron.userId).orFail(s"Missing user for $prevPatron").flatMap { user =>
                  giftTo match
                    case Some(to) => gift(user, to, money)
                    case None =>
                      for
                        customer <- stripeClient.getCustomer(customerId)
                        freq = if customer.exists(_.renew) then Freq.Monthly else Freq.Onetime
                        patron = prevPatron
                          .copy(lastLevelUp = prevPatron.lastLevelUp.orElse(nowInstant.some))
                          .levelUpIfPossible
                          .expireInOneMonth(freq == Freq.Onetime)
                        _ <- mongo.patron.update.one(bid(prevPatron.id), patron)
                        _ <- setDbUserPlanOnCharge(user, prevPatron.canLevelUp)
                        _ <- isLifetime.so(setLifetime(user))
                      yield ()
                }
          yield ()

    def onSubscriptionDeleted(sub: StripeSubscription): Funit =
      customerIdPatron(sub.customer).flatMapz { patron =>
        userApi
          .byId(patron.userId)
          .orFail(s"Missing user for $patron in onSubscriptionDeleted")
          .flatMap: user =>
            if user.plan.lifetime then funit
            else
              for
                _ <- setDbUserPlan(user.mapPlan(_.disable))
                _ <- mongo.patron.update.one(bid(user.id), patron.removeStripe)
              yield
                notifier.onExpire(user)
                logger.info(s"Unsubbed ${user.username} $sub")
      }

    def customerInfo(user: User, customer: StripeCustomer): Fu[Option[CustomerInfo]] =
      stripeClient
        .getNextInvoice(customer.id)
        .zip(customer.firstSubscription.so(stripeClient.getPaymentMethod))
        .map:
          case (Some(nextInvoice), paymentMethod) =>
            customer.firstSubscription match
              case Some(sub) => CustomerInfo.Monthly(sub, nextInvoice, paymentMethod).some
              case None =>
                logger.warn(s"Can't identify ${user.username} monthly subscription $customer")
                none
          case (None, _) => CustomerInfo.OneTime(customer).some

    private def saveCustomer(user: User, customerId: StripeCustomerId): Funit =
      userPatron(user).flatMap { patronOpt =>
        val patron = patronOpt
          .getOrElse(Patron(_id = user.id))
          .copy(stripe = Patron.Stripe(customerId).some)
        mongo.patron.update.one(bid(user.id), patron, upsert = true).void
      }

    def userCustomerId(user: User): Fu[Option[StripeCustomerId]] =
      userPatron(user).map:
        _.flatMap(_.stripe.map(_.customerId))

    def userCustomer(user: User): Fu[Option[StripeCustomer]] =
      userCustomerId(user).flatMapz(stripeClient.getCustomer)

    def makeCustomer(user: User, data: PlanCheckout): Fu[StripeCustomer] =
      stripeClient.createCustomer(user, data).flatMap { customer =>
        saveCustomer(user, customer.id).inject(customer)
      }

    def patronCustomer(patron: Patron): Fu[Option[StripeCustomer]] =
      patron.stripe.map(_.customerId).so(stripeClient.getCustomer)

    def createSession(
        checkout: PlanCheckout,
        customerId: StripeCustomerId,
        giftTo: Option[User]
    )(using ctx: Context, me: Me, lang: Lang) =
      for
        isLifetime <- pricingApi.isLifetime(checkout.money)
        data = CreateStripeSession(
          customerId,
          checkout,
          NextUrls(cancel = routeUrl(routes.Plan.index()), success = routeUrl(routes.Plan.thanks)),
          giftTo = giftTo,
          isLifetime = isLifetime,
          ip = ctx.ip
        )
        can <- canUse(data.checkout.freq)
        session <-
          if can.yes then
            data.checkout.freq match
              case Freq.Onetime => stripeClient.createOneTimeSession(data)
              case Freq.Monthly => stripeClient.createMonthlySession(data)
          else
            logger.warn(s"${me.username} ${data.ip} ${data.customerId} can't use stripe for ${data.checkout}")
            fufail(StripeClient.CantUseException)
      yield StripeJson.toClient(session)

    def createPaymentUpdateSession(sub: StripeSubscription, nextUrls: NextUrls): Fu[StripeSession] =
      stripeClient.createPaymentUpdateSession(sub, nextUrls)

    def updatePaymentMethod(sub: StripeSubscription, sessionId: String) =
      stripeClient.getSession(sessionId).flatMapz { session =>
        stripeClient
          .setCustomerPaymentMethod(sub.customer, session.setup_intent.payment_method)
          .zip(stripeClient.setSubscriptionPaymentMethod(sub, session.setup_intent.payment_method))
          .void
      }

    def canUse(freq: Freq)(using me: Me, ctx: Context): Fu[StripeCanUse] =
      ip2proxy.ofReq(ctx.req).flatMap { proxy =>
        if proxy.no then fuccess(StripeCanUse.Yes)
        else
          val maxPerWeek = {
            val verifiedBonus = me.isVerified.so(50)
            val nbGamesBonus = math.sqrt(me.count.game / 50)
            val seniorityBonus = math.sqrt(daysBetween(me.createdAt, nowInstant) / 30d)
            verifiedBonus + nbGamesBonus + seniorityBonus
          }.toInt.atLeast(1).atMost(50)
          freq match
            case Freq.Monthly => // prevent several subscriptions in a row
              StripeCanUse.from(
                mongo.charge
                  .countSel:
                    bdoc(
                      "userId" -> me.userId,
                      "date".gt(nowInstant.minusWeeks(1)),
                      "stripe".exists(true),
                      "giftTo".exists(false)
                    )
                  .map(_ < maxPerWeek)
              )
            case Freq.Onetime => // prevents mass gifting or one-time donations
              StripeCanUse.from(
                mongo.charge
                  .countSel:
                    bdoc("userId" -> me.userId, "date".gt(nowInstant.minusWeeks(1)), "stripe".exists(true))
                  .map(_ < maxPerWeek)
              )
      }

    private def customerIdPatron(id: StripeCustomerId): Fu[Option[Patron]] =
      mongo.patron.one[Patron](bdoc("stripe.customerId" -> id))
  end stripe

  object payPal:

    def getEvent = payPalClient.getEvent

    def onLegacyCharge(ipn: PlanForm.Ipn, key: String)(using ip: IpAddress): Funit = for
      money <- ipn.money.fold[Fu[Money]](fufail(s"Invalid paypal charge ${ipn.txnId}"))(fuccess)
      pricing <- pricingApi.pricingFor(money.currency).orFail(s"Invalid paypal currency $money")
      usd <- currencyApi.toUsd(money).orFail(s"Invalid paypal currency $money")
      isLifetime <- pricingApi.isLifetime(money)
      giftTo <- ipn.giftTo.so(userApi.byId)
      _ <-
        if key != payPalIpnKey.value then
          logger.error(s"Invalid PayPal IPN key $key from $ip ${ipn.userId} $money")
          funit
        else if !pricing.valid(money, giftTo.isDefined) then
          logger.info(s"Ignoring invalid paypal amount from $ip ${ipn.userId} $money ${ipn.txnId}")
          funit
        else
          val charge = Charge.make(
            userId = ipn.userId,
            giftTo = giftTo.map(_.id),
            payPal = Charge
              .PayPalLegacy(
                name = ipn.name,
                email = ipn.email,
                txnId = ipn.txnId,
                subId = ipn.subId,
                ip = ip.value.some
              )
              .some,
            money = money,
            usd = usd
          )
          (addCharge(charge, ipn.country) >> ipn.userId.so(userApi.byId)).flatMapz { user =>
            giftTo match
              case Some(to) => gift(user, to, money)
              case None =>
                val payPal = Patron.PayPalLegacy(ipn.email, ipn.subId, nowInstant)
                for
                  patron <- userPatron(user)
                  _ <- patron match
                    case None =>
                      for
                        _ <- mongo.patron.insert.one(
                          Patron(
                            _id = user.id,
                            payPal = payPal.some,
                            lastLevelUp = Some(nowInstant)
                          ).expireInOneMonth
                        )
                        _ <- setDbUserPlanOnCharge(user, levelUp = false)
                      yield ()
                    case Some(patron) =>
                      val p2 = patron
                        .copy(
                          payPal = payPal.some,
                          free = none
                        )
                        .levelUpIfPossible
                        .expireInOneMonth
                      for
                        _ <- mongo.patron.update.one(bid(patron.id), p2)
                        _ <- setDbUserPlanOnCharge(user, patron.canLevelUp)
                      yield ()
                  _ <- isLifetime.so(setLifetime(user))
                yield logger.info(s"Charged ${user.username} with paypal: $money")
          }
    yield ()

    def userSubscriptionId(user: User): Fu[Option[PayPalSubscriptionId]] =
      userPatron(user).map:
        _.flatMap(_.payPalCheckout.flatMap(_.subscriptionId))

    def userSubscription(user: User): Fu[Option[PayPalSubscription]] =
      userSubscriptionId(user).flatMapz(payPalClient.getSubscription)

    def createOrder(checkout: PlanCheckout, user: User, giftTo: Option[User]) =
      for
        isLifetime <- pricingApi.isLifetime(checkout.money)
        order <- payPalClient.createOrder(CreatePayPalOrder(checkout, user, giftTo, isLifetime))
      yield order

    def createSubscription(checkout: PlanCheckout, user: User) =
      payPalClient.createSubscription(checkout, user)

    def captureOrder(orderId: PayPalOrderId)(using ip: IpAddress) = for
      order <- payPalClient.captureOrder(orderId)
      money <- order.capturedMoney.fold[Fu[Money]](fufail(s"Invalid paypal capture $order"))(fuccess)
      pricing <- pricingApi.pricingFor(money.currency).orFail(s"Invalid paypal currency $money")
      usd <- currencyApi.toUsd(money).orFail(s"Invalid paypal currency $money")
      isLifetime <- pricingApi.isLifetime(money)
      giftTo <- order.giftTo.so(userApi.byId)
      _ <-
        if !pricing.valid(money, giftTo.isDefined) then
          logger.info(s"Ignoring invalid paypal amount from $ip ${order.userId} $money ${orderId}")
          funit
        else
          val charge = Charge.make(
            userId = order.userId,
            giftTo = giftTo.map(_.id),
            payPalCheckout = Patron.PayPalCheckout(order.id, order.payer.id, none).some,
            money = money,
            usd = usd
          )
          (addCharge(charge, order.country) >> order.userId.so(userApi.byId)).flatMapz { user =>
            giftTo match
              case Some(to) => gift(user, to, money)
              case None =>
                def newPayPalCheckout = Patron.PayPalCheckout(order.id, order.payer.id, none)
                for
                  patron <- userPatron(user)
                  _ <- patron match
                    case None =>
                      for
                        _ <- mongo.patron.insert.one(
                          Patron(
                            _id = user.id,
                            payPalCheckout = newPayPalCheckout.some,
                            lastLevelUp = Some(nowInstant)
                          ).expireInOneMonth
                        )
                        _ <- setDbUserPlanOnCharge(user, levelUp = false)
                      yield ()
                    case Some(patron) =>
                      val p2 = patron
                        .copy(
                          payPalCheckout = patron.payPalCheckout.orElse(newPayPalCheckout.some),
                          free = none
                        )
                        .levelUpIfPossible
                        .expireInOneMonth
                      for
                        _ <- mongo.patron.update.one(bid(patron.id), p2)
                        _ <- setDbUserPlanOnCharge(user, patron.canLevelUp)
                      yield ()
                  _ <- isLifetime.so(setLifetime(user))
                yield logger.info(s"Charged ${user.username} with paypal: $money")
          }
    yield ()

    def captureSubscription(orderId: PayPalOrderId, subId: PayPalSubscriptionId, user: User)(using
        ip: IpAddress
    ) = for
      order <- payPalClient.getOrder(orderId).orFail(s"Missing paypal order for id $orderId")
      sub <- payPalClient.getSubscription(subId).orFail(s"Missing paypal subscription for order $order")
      money = sub.capturedMoney
      pricing <- pricingApi.pricingFor(money.currency).orFail(s"Invalid paypal currency $money")
      usd <- currencyApi.toUsd(money).orFail(s"Invalid paypal currency $money")
      _ <-
        if !pricing.valid(money, isGift = false) then
          logger.info(s"Ignoring invalid paypal amount from $ip ${order.userId} $money $orderId")
          funit
        else
          val charge = Charge.make(
            userId = user.id.some,
            giftTo = None,
            payPalCheckout = Patron.PayPalCheckout(order.id, order.payer.id, sub.id.some).some,
            money = money,
            usd = usd
          )
          addSubscriptionCharge(charge, user, order.country)
    yield ()

    def subscriptionUser(id: PayPalSubscriptionId): Fu[Option[User]] =
      subscriptionIdPatron(id).flatMap(_.map(_.id).so(userApi.byId))

    // Records a subscription payment if it didn't get run in the happy path:
    // - if the browser's call to captureSubscription fails or never happens (tab closed, network error)
    // - then a later payment won't renew because onCaptureCompleted tries to copy the previous charge,
    //   and there isn't one to copy. This records that payment too.
    // Once this succeeds, or if the original captureSubscription succeeded, then this method does nothing
    // and onCaptureCompleted will renew it.
    // Waits first, to give captureSubscription and onCaptureCompleted time to record it.
    def recordMissingSubscriptionPayment(capture: PayPalCapture): Funit =
      capture.subscriptionId.so: subId =>
        lila.common.LilaFuture
          .delay(2.minutes):
            for
              user <- userApi.byId(capture.userId).orFail(s"Missing user for paypal capture $capture")
              recorded <- mongo.charge.exists:
                // hit the userId index.
                // payPal.subId: legacy subscriptions are recorded from IPN, see onLegacyCharge
                bdoc(
                  "userId" -> user.id,
                  "$or" -> List(bdoc("payPalCheckout.subscriptionId" -> subId), bdoc("payPal.subId" -> subId))
                )
              _ <- recorded.not.so(recordSubscriptionPayment(capture, subId, user))
            yield ()
          .logFailure(logger, e => s"Failed to record missing payment of paypal subscription $subId: $e")

    private def recordSubscriptionPayment(capture: PayPalCapture, subId: PayPalSubscriptionId, user: User) =
      for
        money <- capture.capturedMoney.fold(fufail(s"Incomplete paypal capture $capture"))(fuccess)
        pricing <- pricingApi.pricingFor(money.currency).orFail(s"Invalid paypal currency $money")
        usd <- currencyApi.toUsd(money).orFail(s"Invalid paypal currency $money")
        // also works if the subscription was cancelled since: the payment still counts
        payer <- payPalClient.getSubscriber(subId).orFail(s"Missing paypal subscription $subId")
        _ <-
          if !pricing.valid(money, isGift = false) then
            logger.warn(s"Ignoring invalid paypal amount from webhook ${user.username} $money $subId")
            funit
          else
            val charge = Charge.make(
              userId = user.id.some,
              giftTo = None,
              // without the browser there is no order: the subscription id stands in for it
              payPalCheckout = Patron.PayPalCheckout(PayPalOrderId(subId.value), payer.id, subId.some).some,
              money = money,
              usd = usd
            )
            for _ <- addSubscriptionCharge(charge, user, payer.address.flatMap(_.country_code))
            yield logger.info:
              s"Recorded missing payment of paypal subscription $subId from webhook: ${user.username} $money"
      yield ()

    def onSaleCompleted(sale: PayPalSale) = onCaptureCompleted(sale.toCapture)

    // only used for automatically renewing subscription charges
    def onCaptureCompleted(capture: PayPalCapture) =
      capture.subscriptionId.map { subId =>
        for
          user <- userApi.byId(capture.userId).orFail(s"Missing user for paypal capture $capture")
          // look for previous charge
          previous <- mongo.charge
            // hit the userId index
            .find(bdoc("userId" -> user.id, "payPalCheckout.subscriptionId" -> subId))
            .sort(bdoc("date" -> -1))
            .one[Charge]
            // avoid duplicating the initial charge
            .map(_.filter(_.date.isBefore(nowInstant.minusMinutes(3))))
          _ <- previous.so { prev =>
            logger.info(s"Renewing paypal checkout subscription with $capture")
            addSubscriptionCharge(prev.copyAsNew, user, none)
          }
        yield ()
      } | funit

    private def addSubscriptionCharge(charge: Charge, user: User, country: Option[Country]) = for
      _ <- addCharge(charge, country)
      _ <- userPatron(user).flatMap:
        case None =>
          mongo.patron.insert.one(
            Patron(
              _id = user.id,
              payPalCheckout = charge.payPalCheckout,
              lastLevelUp = Some(nowInstant)
            ).expireInOneMonth
          ) >>
            setDbUserPlanOnCharge(user, levelUp = false)
        case Some(patron) =>
          val p2 = patron
            .copy(
              payPalCheckout = charge.payPalCheckout,
              stripe = none,
              free = none
            )
            .levelUpIfPossible
            .expireInOneMonth
          mongo.patron.update.one(bid(patron.id), p2) >>
            setDbUserPlanOnCharge(user, patron.canLevelUp)
      isLifetime <- pricingApi.isLifetime(charge.money)
      _ <- isLifetime.so(setLifetime(user))
    yield logger.info(s"Charged ${user.username} with paypal checkout: $charge")

    private def subscriptionIdPatron(id: PayPalSubscriptionId): Fu[Option[Patron]] =
      mongo.patron.one[Patron](bdoc("payPalCheckout.subscriptionId" -> id))
  end payPal

  private def setDbUserPlanOnCharge(from: User, levelUp: Boolean): Funit =
    val user = from.mapPlan(p => if levelUp then p.incMonths else p.enable)
    notifier.onCharge(user)
    for _ <- setDbUserPlan(user)
    yield maybeNotifyColorUnlock(from, user)

  private def maybeNotifyColorUnlock(before: User, after: User): Unit =
    (before, after).pairMap(_.patronTier.map(_.color.id)) match
      case (Some(tierBefore), Some(tierAfter)) if tierAfter > tierBefore =>
        Bus.pub:
          lila.core.msg.SystemMsg.standard(after.id, s"New wing unlocked! ${routeUrl(routes.Plan.index())}")
      case _ =>

  import PlanApi.SyncResult.{ ReloadUser, Synced }

  def sync(user: User): Fu[PlanApi.SyncResult] =
    userPatron(user).flatMap:

      case None if user.plan.active =>
        logger.warn(s"${user.username} sync: disable plan of non-patron")
        setDbUserPlan(user.mapPlan(_.disable)).inject(ReloadUser)

      case None => fuccess(Synced(none, none, none))

      case Some(patron) =>
        (patron.stripe, patron.payPalCheckout, patron.payPal) match

          case (Some(stripe), _, _) =>
            stripeClient
              .getCustomer(stripe.customerId)
              .flatMap:
                case None =>
                  logger.warn(s"${user.username} sync: unset DB patron that's not in stripe")
                  mongo.patron.update.one(bid(patron.id), patron.removeStripe) >> sync(user)
                case Some(customer) if customer.firstSubscription.exists(_.isActive) && !user.plan.active =>
                  logger.warn(s"${user.username} sync: enable plan of customer with a stripe subscription")
                  for _ <- setDbUserPlan(user.mapPlan(_.enable)) yield ReloadUser
                case customer => fuccess(Synced(patron.some, customer, none))

          case (_, Some(Patron.PayPalCheckout(_, _, Some(subId))), _) =>
            payPalClient
              .getSubscription(subId)
              .flatMap:
                case None =>
                  logger.warn(s"${user.username} sync: unset DB patron that's not in paypal")
                  mongo.patron.update.one(bid(patron.id), patron.removePayPalCheckout) >> sync(user)
                case Some(subscription) if subscription.isActive && !user.plan.active =>
                  logger.warn(s"${user.username} sync: enable plan of customer with a payPal subscription")
                  setDbUserPlan(user.mapPlan(_.enable)).inject(ReloadUser)
                case subscription => fuccess(Synced(patron.some, none, subscription))

          case (_, _, Some(_)) =>
            if !user.plan.active then
              logger.warn(s"${user.username} sync: enable plan of customer with paypal")
              setDbUserPlan(user.mapPlan(_.enable)).inject(ReloadUser)
            else fuccess(Synced(patron.some, none, none))

          case (None, None, None) if user.plan.lifetime => fuccess(Synced(patron.some, none, none))

          case (None, None, None) if user.plan.active && patron.free.isEmpty =>
            logger.warn(s"${user.username} sync: disable plan of patron with no paypal or stripe")
            setDbUserPlan(user.mapPlan(_.disable)).inject(ReloadUser)

          case _ => fuccess(Synced(patron.some, none, none))

  def setLifetime(user: User): Funit =
    if user.plan.isEmpty then Bus.pub(lila.core.plan.MonthInc(user.id, 0))
    for
      _ <- userApi.setPlan(user, user.plan.enable.copy(lifetime = true).some)
      _ <- mongo.patron.update
        .one(
          bid(user.id),
          set(
            "lastLevelUp" -> nowInstant,
            "free" -> Patron.Free(nowInstant, by = none)
          ),
          upsert = true
        )
    yield lightUserApi.invalidate(user.id)

  def setMonths(user: User, months: Int): Funit =
    for _ <- userApi.setPlan(user, user.plan.copy(months = months).some)
    yield lightUserApi.invalidate(user.id)

  private[plan] def freeMonths(userStr: String, nbMonths: Int): Funit =
    userApi.byId(UserStr(userStr)).flatMapz(freeMonths(_, nbMonths))

  def freeMonths(user: User, nbMonths: Int): Funit =
    for _ <- mongo.patron.update
        .one(
          bid(user.id),
          set(
            "lastLevelUp" -> nowInstant,
            "free" -> Patron.Free(nowInstant, by = none),
            "expiresAt" -> nowInstant.plusMonths(nbMonths)
          ),
          upsert = true
        )
    yield setDbUserPlanOnCharge(user, levelUp = false)

  def gift(from: User, to: User, money: Money): Funit =
    for
      toPatronOpt <- userPatron(to)
      lifetimeGift <- pricingApi.isLifetime(money)
      hasLifetime = to.plan.lifetime || lifetimeGift
      _ <- mongo.patron.update.one(
        bid(to.id),
        set(
          "lastLevelUp" -> nowInstant,
          "free" -> Patron.Free(nowInstant, by = from.id.some),
          "expiresAt" -> Option.unless(hasLifetime)(nowInstant.plusMonths(1))
        ),
        upsert = true
      )
      newTo = to.mapPlan: p =>
        val p2 = if toPatronOpt.exists(_.canLevelUp) then p.incMonths else p.enable
        p2.copy(lifetime = hasLifetime)
      _ <- setDbUserPlan(newTo)
    yield notifier.onGift(from, newTo, lifetimeGift)

  def recentGiftFrom(from: User): Fu[Option[LightUser]] =
    mongo.patron
      .find(
        bdoc(
          "free.by" -> from.id,
          "free.at".gt(nowInstant.minusMinutes(2))
        )
      )
      .sort(sort.desc("free.at"))
      .one[Patron]
      .flatMapz: gift =>
        lightUserApi.async(gift.userId)

  def remove(user: User): Funit =
    for _ <- userApi.setPlan(user, none)
    yield lightUserApi.invalidate(user.id)

  private val recentChargeUserIdsNb = 100
  private val recentChargeUserIdsCache = cacheApi.unit[List[UserId]]("plan.recentChargesOf"):
    _.refreshAfterWrite(30.minutes).buildAsyncTimeout(): _ =>
      mongo.charge
        .primitive[UserId](
          bdoc("date" -> gt(nowInstant.minusWeeks(1))),
          sort = bdoc("date" -> -1),
          nb = recentChargeUserIdsNb * 3 / 2,
          "userId"
        )
        .flatMap(filterUserIds)
        .dmap(_.take(recentChargeUserIdsNb))

  private def filterUserIds(ids: List[UserId]): Fu[List[UserId]] =
    val dedup = ids.distinct
    userApi.filterByEnabledPatrons(dedup).map { enableds =>
      dedup.filter(enableds.contains)
    }

  def recentChargeUserIds: Fu[List[UserId]] = recentChargeUserIdsCache.getUnit

  def recentChargesOf(user: User): Fu[List[Charge]] =
    mongo.charge
      .find(
        or(
          bdoc("userId" -> user.id),
          bdoc("giftTo" -> user.id)
        )
      )
      .sort(bdoc("date" -> -1))
      .cursor[Charge]()
      .list(200)

  def giftsFrom(user: User): Fu[List[Charge.Gift]] =
    mongo.charge
      .find(bdoc("userId" -> user.id, "giftTo".exists(true)))
      .sort(bdoc("date" -> -1))
      .cursor[Charge]()
      .list(200)
      .map(_.flatMap(_.toGift))

  def paginator(page: Int): Fu[Paginator[LightUser]] =
    Paginator(
      adapter = new Adapter[Bdoc](
        collection = mongo.patron,
        selector = emptyBdoc,
        projection = bid(true).some,
        sort = bdoc("score" -> -1),
        _.sec
      ).map(_.getAsOpt[UserId]("_id"))
        .mapFutureList: ids =>
          lightUserApi.asyncManyFallback(ids.flatten),
      currentPage = page,
      maxPerPage = MaxPerPage(120)
    )

  private[plan] def onEmailChange(userId: UserId, email: EmailAddress): Funit =
    userApi.enabledById(userId).flatMapz { user =>
      stripe
        .userCustomer(user)
        .flatMap:
          _.filterNot(_.email.has(email.value)).so:
            stripeClient.setCustomerEmail(_, email)
    }

  private def addCharge(charge: Charge, country: Option[Country]): Funit = for
    _ <- mongo.charge.insert.one(charge)
    _ <- monitorCharge(charge, country)
  yield recentChargeUserIdsCache.invalidateUnit()

  private def monitorCharge(charge: Charge, country: Option[Country]): Funit =
    lila.mon.plan.charge
      .countryCents(
        country = country.fold("unknown")(_.value),
        currency = charge.money.currency,
        service = charge.serviceName,
        gift = charge.giftTo.isDefined
      )
      .record(charge.usd.cents)
    charge.userId.so { userId =>
      mongo.charge
        .countSel(bdoc("userId" -> userId))
        .map {
          case 1 => lila.mon.plan.charge.first(charge.serviceName).increment()
          case _ =>
        }
        .void
    } >>
      monthlyGoalApi.get
        .map: m =>
          Bus.pub:
            lila.core.plan.ChargeEvent(
              username = charge.userId.map(lightUserApi.syncFallback).fold(UserName("Anonymous"))(_.name),
              cents = charge.usd.cents,
              percent = m.percent,
              nowInstant
            )
          lila.mon.plan.goal.update(m.goal.cents)
          lila.mon.plan.current.update(m.current.cents)
          lila.mon.plan.percent.update(m.percent)
          if charge.isPayPalLegacy then lila.mon.plan.paypalLegacy.amount.record(charge.usd.cents)
          else if charge.isPayPalCheckout then lila.mon.plan.paypalCheckout.amount.record(charge.usd.cents)
          else if charge.isStripe then lila.mon.plan.stripe.record(charge.usd.cents)
        .void

  private def setDbUserPlan(user: User): Funit =
    for _ <- userApi.setPlan(user, user.plan.some) yield lightUserApi.invalidate(user.id)

  def userPatron(user: User): Fu[Option[Patron]] = mongo.patron.one[Patron](bid(user.id))

  extension (u: User) def mapPlan(f: Update[lila.core.user.Plan]) = u.copy(plan = f(u.plan))

object PlanApi:

  enum SyncResult:
    case ReloadUser
    case Synced(
        patron: Option[Patron],
        stripeCustomer: Option[StripeCustomer],
        payPalSubscription: Option[PayPalSubscription]
    )
