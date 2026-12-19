package lila.plan

import play.api.libs.json.*

final class PlanWebhook(api: PlanApi)(using Executor):

  import JsonHandlers.stripe.given
  import JsonHandlers.payPal.given

  private lazy val stripeLogger = lila.log("plan.stripe.webhook")
  private lazy val payPalLogger = lila.log("plan.payPal.webhook")

  // Never trust an incoming webhook call.
  // Only read the Event ID from it,
  // then fetch the event from the stripe API.
  def stripe(js: JsValue): Funit =
    js.str("id")
      .so(api.stripe.getEvent)
      .flatMap:
        case None =>
          stripeLogger.warn(s"Forged $js")
          funit
        case Some(event) =>
          ~(for
            id <- event.str("id")
            name <- event.str("type")
            data <- (event \ "data" \ "object").asOpt[JsObject]
          yield
            lila.mon.plan.webhook("stripe", name).increment()
            stripeLogger.debug(s"$name $id ${Json.stringify(data).take(100)}")
            name match
              case "customer.subscription.deleted" =>
                withJson(data, stripeLogger, "subscription.deleted")(api.stripe.onSubscriptionDeleted)
              case "charge.succeeded" =>
                withJson(data, stripeLogger, "charge.succeeded")(api.stripe.onCharge)
              case _ => funit
          )

  def payPal(js: JsValue): Funit =
    js.get[PayPalEventId]("id")
      .so(api.payPal.getEvent)
      .flatMap:
        case None =>
          payPalLogger.warn(s"Forged event ${js.str("id")} ${Json.stringify(js).take(2000)}")
          funit
        case Some(event) =>
          lila.mon.plan.webhook("payPal", event.tpe).increment()
          payPalLogger.info:
            s"${event.tpe}: ${event.id} / ${event.resourceTpe}: ${event.resourceId} / ${event.showResource}"
          recordMissingSubscriptionPayment(event)
          event.tpe match
            case "PAYMENT.CAPTURE.COMPLETED" =>
              withJson(event.resource, payPalLogger, "paypal.capture")(api.payPal.onCaptureCompleted)
            case "PAYMENT.SALE.COMPLETED" =>
              withJson(event.resource, payPalLogger, "paypal.sale")(api.payPal.onSaleCompleted)
            case "BILLING.SUBSCRIPTION.ACTIVATED" => funit
            case "BILLING.SUBSCRIPTION.CANCELLED" =>
              event.resourceId
                .map(PayPalSubscriptionId.apply)
                .so(api.payPal.subscriptionUser)
                .flatMapz(api.cancel)

            case _ => funit

  private def recordMissingSubscriptionPayment(event: PayPalEvent): Unit =
    for
      sale <- event.resource.asOpt[PayPalSale]
      if event.tpe == "PAYMENT.SALE.COMPLETED"
    do api.payPal.recordMissingSubscriptionPayment(sale.toCapture)

  private def withJson[A: Reads](js: JsValue, logger: lila.log.Logger, name: String)(f: A => Funit): Funit =
    js.validate[A]
      .fold(
        err =>
          logger.error(s"Unreadable $name $err $js")
          funit
        ,
        f
      )
