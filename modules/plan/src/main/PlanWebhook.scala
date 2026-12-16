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
                val sub = data.asOpt[StripeSubscription].err(s"Invalid subscription $data")
                api.stripe.onSubscriptionDeleted(sub)
              case "charge.succeeded" =>
                val charge = data.asOpt[StripeCharge].err(s"Invalid charge $data")
                api.stripe.onCharge(charge)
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
              Json
                .fromJson[PayPalCapture](event.resource)
                .fold(
                  _ =>
                    payPalLogger.error:
                      s"Unreadable PayPalCapture ${event.showResource}"
                    funit
                  ,
                  capture =>
                    fuccess:
                      api.payPal.onCaptureCompleted(capture)
                )
            case "PAYMENT.SALE.COMPLETED" =>
              Json
                .fromJson[PayPalSale](event.resource)
                .fold(
                  _ =>
                    payPalLogger.error(s"Unreadable PayPalSale ${event.showResource}")
                    funit
                  ,
                  sale =>
                    fuccess {
                      api.payPal.onCaptureCompleted(sale.toCapture)
                    }
                )
            case "BILLING.SUBSCRIPTION.ACTIVATED" => funit
            case "BILLING.SUBSCRIPTION.CANCELLED" =>
              event.resourceId
                .map(
                  PayPalSubscriptionId.apply
                )
                .so(api.payPal.subscriptionUser)
                .flatMapz(api.cancel)

            case _ => funit

  private def recordMissingSubscriptionPayment(event: PayPalEvent): Unit =
    if event.tpe == "PAYMENT.SALE.COMPLETED" then
      event.resource
        .asOpt[PayPalSale]
        .foreach: sale =>
          api.payPal.recordMissingSubscriptionPayment(sale.toCapture)
